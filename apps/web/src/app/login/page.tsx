'use client';

import type { AuthResponse, SecondFactorChallenge } from '@smartschool/contracts';
import { Button, Field, Input } from '@smartschool/ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { type FormEvent, useEffect, useState } from 'react';
import { BrandMark } from '@/components/brand';
import { LanguageToggle } from '@/components/language-toggle';
import { useErrorMessage } from '@/components/query-state';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';

type Mode = 'password' | 'otp-request' | 'otp-verify';

export default function LoginPage() {
  const t = useTranslations();
  const errorMessage = useErrorMessage();
  const router = useRouter();
  const { signedIn, status } = useSession();
  const [mode, setMode] = useState<Mode | 'second-factor'>('password');
  const [challenge, setChallenge] = useState<{ token: string; mobile: string } | null>(null);
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [mobile, setMobile] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (status === 'authenticated') router.replace('/home');
  }, [status, router]);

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

  const onPassword = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      const res = await api<AuthResponse | SecondFactorChallenge>('/auth/login', { method: 'POST', body: { identifier, password } });
      if ('twoFactorRequired' in res) {
        setChallenge({ token: res.challenge, mobile: res.mobile });
        setCode('');
        setMode('second-factor');
        return;
      }
      signedIn(res);
      router.replace('/home');
    });
  };

  const onRequestOtp = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      await api('/auth/otp/request', { method: 'POST', body: { mobile, purpose: 'login' } });
      setMode('otp-verify');
    });
  };

  const onVerifyOtp = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      const res = await api<AuthResponse>('/auth/otp/verify', { method: 'POST', body: { mobile, code, purpose: 'login' } });
      signedIn(res);
      router.replace('/home');
    });
  };

  return (
    <main className="grid min-h-dvh lg:grid-cols-2">
      <section className="flex flex-col px-5 py-6 sm:px-10">
        <header className="flex items-center justify-between">
          <BrandMark />
          <LanguageToggle />
        </header>
        <div className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center py-10">
          <h1 className="text-2xl font-semibold tracking-tight">{t('auth.title')}</h1>
          <p className="mt-1 text-sm text-muted">{t('auth.subtitle')}</p>

          {error ? (
            <p role="alert" className="mt-5 rounded-md bg-danger-soft px-3 py-2 text-sm font-medium text-danger">
              {error}
            </p>
          ) : null}

          {mode === 'password' ? (
            <form onSubmit={onPassword} className="mt-6 grid gap-4">
              <Field label={t('auth.mobileOrEmail')}>
                <Input value={identifier} onChange={(e) => setIdentifier(e.target.value)} autoComplete="username" inputMode="email" required autoFocus />
              </Field>
              <Field label={t('auth.password')}>
                <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
              </Field>
              <Button type="submit" size="lg" block loading={busy}>
                {t('auth.signIn')}
              </Button>
              <Button type="button" variant="link" onClick={() => setMode('otp-request')}>
                {t('auth.useOtp')}
              </Button>
            </form>
          ) : null}

          {mode === 'otp-request' ? (
            <form onSubmit={onRequestOtp} className="mt-6 grid gap-4">
              <Field label={t('auth.mobile')}>
                <Input value={mobile} onChange={(e) => setMobile(e.target.value)} type="tel" inputMode="numeric" autoComplete="tel-national" placeholder="98765 43210" required autoFocus />
              </Field>
              <Button type="submit" size="lg" block loading={busy}>
                {t('auth.sendOtp')}
              </Button>
              <Button type="button" variant="link" onClick={() => setMode('password')}>
                {t('auth.usePassword')}
              </Button>
            </form>
          ) : null}

          {mode === 'otp-verify' ? (
            <form onSubmit={onVerifyOtp} className="mt-6 grid gap-4">
              <p className="text-sm text-muted">{t('auth.otpSent', { mobile: `••••••${mobile.replace(/\D/g, '').slice(-4)}` })}</p>
              <Field label={t('auth.otp')}>
                <Input
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="\d{6}"
                  className="text-center font-mono text-lg tracking-[0.5em]"
                  required
                  autoFocus
                />
              </Field>
              <Button type="submit" size="lg" block loading={busy} disabled={code.length !== 6}>
                {t('auth.verify')}
              </Button>
              <Button type="button" variant="link" onClick={() => void run(async () => { await api('/auth/otp/request', { method: 'POST', body: { mobile, purpose: 'login' } }); })}>
                {t('auth.resendOtp')}
              </Button>
            </form>
          ) : null}

          {mode === 'second-factor' && challenge ? (
            <form onSubmit={(e) => { e.preventDefault(); void run(async () => { const res = await api<AuthResponse>('/auth/2fa/verify', { method: 'POST', body: { challenge: challenge.token, code } }); signedIn(res); router.replace('/home'); }); }} className="mt-6 grid gap-4">
              <p className="text-sm text-muted">{t('auth.secondFactor', { mobile: challenge.mobile })}</p>
              <Field label={t('auth.otp')}>
                <Input value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" className="text-center font-mono text-lg tracking-[0.5em]" required autoFocus />
              </Field>
              <Button type="submit" size="lg" block loading={busy} disabled={code.length !== 6}>{t('auth.verify')}</Button>
              <Button type="button" variant="link" onClick={() => setMode('password')}>{t('common.back')}</Button>
            </form>
          ) : null}

          <p className="mt-6 text-sm"><Link href="/signup" className="text-brand hover:underline">{t('auth.startTrial')}</Link></p>
          <p className="mt-6 text-xs leading-relaxed text-muted">{t('auth.privacyNotice')}</p>
        </div>
      </section>
      <aside className="relative hidden overflow-hidden bg-brand lg:block" aria-hidden>
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_30%_20%,rgb(255_255_255/0.18),transparent_55%),radial-gradient(circle_at_80%_80%,rgb(0_0_0/0.25),transparent_50%)]" />
        <div className="relative flex h-full flex-col justify-end p-12 text-brand-foreground">
          <p className="max-w-md text-3xl font-semibold leading-tight">{t('app.tagline')}</p>
          <p className="mt-3 max-w-md text-brand-foreground/80">{t('auth.heroBody')}</p>
        </div>
      </aside>
    </main>
  );
}
