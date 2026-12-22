'use client';

import type { AuthResponse } from '@smartschool/contracts';
import { Button, Card, Field, Input, Spinner } from '@smartschool/ui';
import { useQuery } from '@tanstack/react-query';
import { useParams, useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { type FormEvent, useState } from 'react';
import { BrandMark } from '@/components/brand';
import { useErrorMessage } from '@/components/query-state';
import { api } from '@/lib/api';
import { useRoleLabel } from '@/lib/labels';
import { useSession } from '@/lib/session';

/** FR-AUTH-07: staff open the WhatsApp/SMS link, set a password and are signed in. */
export default function InvitePage() {
  const t = useTranslations();
  const roleLabel = useRoleLabel();
  const router = useRouter();
  const errorMessage = useErrorMessage();
  const { signedIn } = useSession();
  const { token } = useParams<{ token: string }>();
  const info = useQuery({ queryKey: ['invite', token], queryFn: () => api<{ name: string; organizationName: string; role: string; status: string }>(`/invitations/${token}`), retry: false });
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (password !== confirm) return setError(t('invite.mismatch'));
    setBusy(true);
    setError(null);
    try {
      const res = await api<AuthResponse>(`/invitations/${token}/accept`, { method: 'POST', body: { password } });
      signedIn(res);
      router.replace('/home');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col px-5 py-8">
      <BrandMark />
      <div className="flex flex-1 flex-col justify-center">
        {info.isLoading ? <Spinner label={t('common.loading')} /> : null}
        {info.error || (info.data && info.data.status !== 'pending') ? (
          <Card className="p-6 text-center">
            <p className="font-medium">{info.data?.status === 'accepted' ? t('invite.used') : t('invite.expired')}</p>
            <Button className="mt-4" variant="secondary" onClick={() => router.push('/login')}>{t('auth.signIn')}</Button>
          </Card>
        ) : null}
        {info.data?.status === 'pending' ? (
          <>
            <h1 className="text-2xl font-semibold tracking-tight">{t('invite.title', { name: info.data.name.split(' ')[0] ?? '' })}</h1>
            <p className="mt-1 text-sm text-muted">{t('invite.body', { school: info.data.organizationName, role: roleLabel(info.data.role) })}</p>
            {error ? <p role="alert" className="mt-4 rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">{error}</p> : null}
            <form onSubmit={submit} className="mt-6 grid gap-4">
              <Field label={t('invite.password')} hint={t('invite.passwordHint')}>
                <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" minLength={8} required autoFocus />
              </Field>
              <Field label={t('invite.confirm')}>
                <Input type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" minLength={8} required />
              </Field>
              <Button type="submit" size="lg" block loading={busy}>{t('invite.accept')}</Button>
            </form>
          </>
        ) : null}
      </div>
    </main>
  );
}
