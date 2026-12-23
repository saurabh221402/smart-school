'use client';

import { TWO_FACTOR_ROLES } from '@smartschool/contracts';
import { Badge, Button, Card, CardBody, CardHeader, Field, Input, PageHeader, Switch, toast } from '@smartschool/ui';
import { Download, FileArchive, ShieldCheck } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { useErrorMessage } from '@/components/query-state';
import { api } from '@/lib/api';
import { can } from '@/lib/nav';
import { useAction, useScopedQuery } from '@/lib/query';
import { useSession } from '@/lib/session';
import { useShellContext } from '@/lib/use-context';

/** The signed-in person's own settings: two-factor sign-in, personal data, and (owners) the full export. */
export default function AccountPage() {
  const t = useTranslations();
  const { user, memberships } = useSession();
  const ctx = useShellContext().data;
  const eligible = !!user && (user.isPlatformAdmin || memberships.some((m) => (TWO_FACTOR_ROLES as readonly string[]).includes(m.role)));
  return (
    <>
      <PageHeader title={t('account.title')} description={user?.name} />
      <div className="grid gap-4 lg:grid-cols-2">
        {eligible && !user?.impersonatedBy ? <TwoFactor /> : null}
        {!user?.impersonatedBy ? <MyData /> : null}
        {memberships.some((m) => m.role === 'owner' || m.role === 'principal') ? <Digest /> : null}
        {can(ctx, 'org.settings.manage') ? <OrgExport /> : null}
      </div>
    </>
  );
}

function TwoFactor() {
  const t = useTranslations();
  const errorMessage = useErrorMessage();
  const { user } = useSession();
  const [enabled, setEnabled] = useState(!!user?.twoFactorEnabled);
  const [sent, setSent] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const send = async () => {
    try {
      setSent((await api<{ mobile: string }>('/auth/2fa/code', { method: 'POST' })).mobile);
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  const confirm = async () => {
    setBusy(true);
    try {
      const r = await api<{ enabled: boolean }>('/auth/2fa', { method: 'PUT', body: { enabled: !enabled, code } });
      setEnabled(r.enabled);
      setSent(null);
      setCode('');
      toast.success(r.enabled ? t('account.twoFactorOn') : t('account.twoFactorOff'));
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card>
      <CardHeader title={t('account.twoFactor')} description={t('account.twoFactorHint')} action={<Badge tone={enabled ? 'good' : undefined}><ShieldCheck className="mr-1 size-3" />{enabled ? t('account.on') : t('account.off')}</Badge>} />
      <CardBody className="grid gap-3">
        {user?.isPlatformAdmin ? <p className="text-sm text-muted">{t('account.platformAlways')}</p> : sent ? (
          <div className="flex items-end gap-2">
            <Field label={t('account.codeSent', { mobile: sent })} className="flex-1"><Input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} /></Field>
            <Button onClick={() => void confirm()} loading={busy} disabled={code.length !== 6}>{enabled ? t('account.turnOff') : t('account.turnOn')}</Button>
          </div>
        ) : <Button variant="secondary" className="justify-self-start" onClick={() => void send()}>{enabled ? t('account.turnOff') : t('account.turnOn')}</Button>}
      </CardBody>
    </Card>
  );
}

function MyData() {
  const t = useTranslations();
  const errorMessage = useErrorMessage();
  const download = async () => {
    try {
      const data = await api<unknown>('/me/data');
      const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
      Object.assign(document.createElement('a'), { href: url, download: 'my-smartschool-data.json' }).click();
      URL.revokeObjectURL(url);
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  return (
    <Card>
      <CardHeader title={t('account.myData')} description={t('account.myDataHint')} />
      <CardBody><Button variant="secondary" onClick={() => void download()}><Download />{t('account.downloadMyData')}</Button></CardBody>
    </Card>
  );
}

interface ExportRow { id: string; status: string; createdAt: string; finishedAt: string | null; ready: boolean }

function OrgExport() {
  const t = useTranslations();
  const errorMessage = useErrorMessage();
  const q = useScopedQuery<ExportRow[]>(['exports'], '/exports', { refetchInterval: (query) => (query.state.data?.some((e) => e.status === 'queued' || e.status === 'running') ? 3000 : false) });
  const start = useAction(() => ({ path: '/exports', method: 'POST' }), { invalidate: ['exports'], success: t('account.exportStarted') });
  const open = async (id: string) => {
    try {
      window.open((await api<{ url: string }>(`/exports/${id}/url`)).url, '_blank', 'noopener');
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  return (
    <Card className="lg:col-span-2">
      <CardHeader title={t('account.orgExport')} description={t('account.orgExportHint')} action={<Button size="sm" onClick={() => start.mutate()} loading={start.isPending}><FileArchive />{t('account.startExport')}</Button>} />
      <CardBody>
        <ul className="divide-y divide-border text-sm">
          {q.data?.map((e) => (
            <li key={e.id} className="flex items-center gap-3 py-2">
              <span className="flex-1">{new Date(e.createdAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' })}</span>
              <Badge tone={e.status === 'done' ? 'good' : e.status === 'failed' ? 'bad' : 'brand'}>{t(`account.exportStatus.${e.status as 'done'}`)}</Badge>
              {e.ready ? <Button size="sm" variant="ghost" onClick={() => void open(e.id)}><Download />{t('billing.download')}</Button> : null}
            </li>
          ))}
        </ul>
      </CardBody>
    </Card>
  );
}

function Digest() {
  const t = useTranslations();
  const q = useScopedQuery<{ digest?: boolean }>(['preferences'], '/me/preferences');
  const save = useAction((enabled: boolean) => ({ path: '/me/preferences/digest', method: 'PUT', body: { enabled } }), { invalidate: ['preferences'], success: t('common.saved') });
  const on = q.data?.digest !== false;
  return (
    <Card>
      <CardHeader title={t('account.digest')} description={t('account.digestHint')} />
      <CardBody><label className="flex items-center gap-3 text-sm"><Switch checked={on} onCheckedChange={(v) => save.mutate(v)} aria-label={t('account.digest')} />{on ? t('account.on') : t('account.off')}</label></CardBody>
    </Card>
  );
}
