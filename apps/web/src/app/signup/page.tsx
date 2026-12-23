'use client';

import type { AuthResponse } from '@smartschool/contracts';
import { Button, Field, Input, Select } from '@smartschool/ui';
import { CheckCircle2 } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { type FormEvent, useState } from 'react';
import { BrandMark } from '@/components/brand';
import { LanguageToggle } from '@/components/language-toggle';
import { useErrorMessage } from '@/components/query-state';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';

const BOARDS = ['CBSE', 'ICSE', 'STATE', 'IB', 'CAMBRIDGE', 'OTHER'] as const;
const STATES = ['Andhra Pradesh', 'Assam', 'Bihar', 'Chandigarh', 'Chhattisgarh', 'Delhi', 'Goa', 'Gujarat', 'Haryana', 'Himachal Pradesh', 'Jammu and Kashmir', 'Jharkhand', 'Karnataka', 'Kerala', 'Madhya Pradesh', 'Maharashtra', 'Odisha', 'Punjab', 'Rajasthan', 'Tamil Nadu', 'Telangana', 'Uttar Pradesh', 'Uttarakhand', 'West Bengal'];

/** FR-ONB-01 self-serve signup: school details → verify mobile → password → setup wizard. */
export default function SignupPage() {
  const t = useTranslations();
  const router = useRouter();
  const errorMessage = useErrorMessage();
  const { signedIn } = useSession();
  const [step, setStep] = useState<'school' | 'verify'>('school');
  const [f, setF] = useState(() => ({ schoolName: '', city: '', state: 'Delhi', board: 'CBSE', students: '300', adminName: '', mobile: '', password: '', code: '', website: '', referralCode: typeof window === 'undefined' ? '' : (new URLSearchParams(window.location.search).get('ref') ?? '').toUpperCase().slice(0, 40) }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const sendOtp = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      await api('/public/signup/otp', { method: 'POST', body: { mobile: f.mobile } });
      setStep('verify');
    });
  };
  const create = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      const res = await api<AuthResponse>('/public/signup', { method: 'POST', body: { ...f, students: Number(f.students) || 1, website: f.website || undefined, referralCode: f.referralCode.trim() || undefined } });
      signedIn(res);
      router.replace('/setup');
    });
  };

  return (
    <main className="grid min-h-dvh lg:grid-cols-2">
      <section className="hidden bg-brand p-10 text-brand-foreground lg:flex lg:flex-col lg:justify-between">
        <BrandMark />
        <div className="grid gap-4">
          <h2 className="text-3xl font-semibold leading-tight">{t('signup.heroTitle')}</h2>
          <ul className="grid gap-2 text-sm opacity-90">
            {(['b1', 'b2', 'b3', 'b4'] as const).map((k) => <li key={k} className="flex items-center gap-2"><CheckCircle2 className="size-4" />{t(`signup.benefits.${k}`)}</li>)}
          </ul>
        </div>
        <p className="text-xs opacity-75">{t('signup.trialNote')}</p>
      </section>
      <section className="flex flex-col p-6 sm:p-10">
        <div className="mb-8 flex items-center justify-between"><span className="lg:invisible"><BrandMark /></span><LanguageToggle /></div>
        <div className="mx-auto w-full max-w-md">
          <h1 className="text-2xl font-semibold">{t('signup.title')}</h1>
          <p className="mb-6 mt-1 text-sm text-muted">{t('signup.subtitle')}</p>
          {step === 'school' ? (
            <form className="grid gap-3" onSubmit={sendOtp}>
              <Field label={t('signup.schoolName')}><Input value={f.schoolName} onChange={set('schoolName')} required minLength={3} autoComplete="organization" /></Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label={t('platformPage.city')}><Input value={f.city} onChange={set('city')} required minLength={2} /></Field>
                <Field label={t('platformPage.state')}><Select value={f.state} onChange={set('state')}>{STATES.map((s) => <option key={s} value={s}>{s}</option>)}</Select></Field>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <Field label={t('platformPage.board')}><Select value={f.board} onChange={set('board')}>{BOARDS.map((b) => <option key={b} value={b}>{b}</option>)}</Select></Field>
                <Field label={t('platformPage.students')}><Input type="number" inputMode="numeric" min={1} value={f.students} onChange={set('students')} required /></Field>
              </div>
              <Field label={t('signup.yourName')}><Input value={f.adminName} onChange={set('adminName')} required minLength={2} autoComplete="name" /></Field>
              <Field label={t('signup.mobile')} hint={t('signup.mobileHint')}><Input type="tel" inputMode="tel" value={f.mobile} onChange={set('mobile')} required autoComplete="tel" /></Field>
              <Field label={t('signup.referral')} optionalLabel={t('common.optional')}><Input value={f.referralCode} onChange={(e) => setF({ ...f, referralCode: e.target.value.toUpperCase() })} maxLength={40} autoComplete="off" /></Field>
              <input type="text" name="website" value={f.website} onChange={set('website')} tabIndex={-1} autoComplete="off" aria-hidden="true" className="hidden" />
              {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
              <Button type="submit" size="lg" loading={busy}>{t('signup.sendOtp')}</Button>
            </form>
          ) : (
            <form className="grid gap-3" onSubmit={create}>
              <p className="text-sm">{t('signup.otpSent', { mobile: f.mobile })}</p>
              <Field label={t('signup.code')}><Input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={f.code} onChange={set('code')} required pattern="\d{6}" /></Field>
              <Field label={t('signup.password')} hint={t('signup.passwordHint')}><Input type="password" autoComplete="new-password" value={f.password} onChange={set('password')} required minLength={8} /></Field>
              {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
              <Button type="submit" size="lg" loading={busy}>{t('signup.create')}</Button>
              <Button type="button" variant="ghost" onClick={() => setStep('school')}>{t('common.back')}</Button>
            </form>
          )}
          <p className="mt-6 text-sm text-muted">{t('signup.haveAccount')} <Link href="/login" className="text-brand hover:underline">{t('auth.signIn')}</Link></p>
          <p className="mt-4 text-xs text-muted">{t('auth.privacyNotice')}</p>
        </div>
      </section>
    </main>
  );
}
