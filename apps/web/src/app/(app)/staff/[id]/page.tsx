'use client';

import { Badge, Button, Card, CardBody, CardHeader, Dialog, EmptyState, Field, Input, Skeleton } from '@smartschool/ui';
import { ArrowLeft, Landmark, Send, UserMinus } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { QueryState } from '@/components/query-state';
import { useRoleLabel } from '@/lib/labels';
import { can } from '@/lib/nav';
import { ddmmyyyy, type StaffRow } from '@/lib/people-types';
import { useAction, useScopedQuery } from '@/lib/query';
import { useShellContext } from '@/lib/use-context';

interface StaffProfile extends StaffRow {
  bank: { accountName: string; accountNumber: string; ifsc: string; bankName?: string; masked: boolean } | null;
  assignments: Array<{ id: string; className: string; sectionName: string; subject: string | null; isClassTeacher: boolean }>;
}

export default function StaffProfilePage() {
  const t = useTranslations();
  const roleLabel = useRoleLabel();
  const { id } = useParams<{ id: string }>();
  const ctx = useShellContext();
  const q = useScopedQuery<StaffProfile>(['staff-member', id], `/staff/${id}`);
  const canManage = can(ctx.data, 'staff.manage');
  const invite = useAction(() => ({ path: `/staff/${id}/invite`, method: 'POST' }), { success: t('staff.inviteResent') });
  const leave = useAction(() => ({ path: `/staff/${id}/leave`, method: 'POST' }), { invalidate: ['staff', 'staff-member'], success: t('settingsPage.saved') });
  const [bankOpen, setBankOpen] = useState(false);
  const s = q.data;

  return (
    <>
      <Link href="/staff" className="mb-3 inline-flex items-center gap-1 text-sm text-muted hover:text-foreground"><ArrowLeft className="size-4" />{t('nav.staff')}</Link>
      <QueryState isLoading={q.isLoading} error={q.error} skeleton={<Skeleton className="h-80" />}>
        {s ? (
          <div className="grid gap-5">
            <Card className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center">
              <div aria-hidden className="grid size-16 place-items-center rounded-2xl bg-brand-soft text-xl font-semibold text-brand">{s.name.slice(0, 1)}</div>
              <div className="min-w-0 flex-1">
                <h1 className="flex flex-wrap items-center gap-2 text-xl font-semibold">{s.name}<Badge tone={s.status === 'left' ? 'warn' : s.activated ? 'good' : 'warn'}>{s.status === 'left' ? t('students.statuses.left') : s.activated ? t('staff.active') : t('staff.invited')}</Badge></h1>
                <p className="text-sm text-muted">{[s.employeeCode, s.role ? roleLabel(s.role) : null, s.designation].filter(Boolean).join(' · ')}</p>
              </div>
              {canManage && s.status === 'active' ? (
                <div className="flex flex-wrap gap-2">
                  {!s.activated ? <Button size="sm" variant="secondary" onClick={() => invite.mutate()} loading={invite.isPending}><Send />{t('staff.resendInvite')}</Button> : null}
                  <Button size="sm" variant="ghost" onClick={() => { if (window.confirm(t('staff.leaveConfirm'))) leave.mutate(); }}><UserMinus />{t('students.markLeft')}</Button>
                </div>
              ) : null}
            </Card>
            <div className="grid gap-5 lg:grid-cols-2">
              <Card>
                <CardHeader title={t('staff.details')} />
                <CardBody>
                  <dl className="divide-y divide-border text-sm">
                    {[
                      [t('auth.mobile'), s.mobile],
                      [t('staff.email'), s.email],
                      [t('staff.department'), s.department],
                      [t('staff.type'), t(`staff.types.${s.type}`)],
                      [t('staff.joinedOn'), ddmmyyyy(s.joinedOn)],
                      [t('staff.qualification'), s.qualification],
                    ].map(([k, v]) => <div key={k} className="flex justify-between gap-4 py-2"><dt className="text-muted">{k}</dt><dd className="text-right font-medium">{v || '–'}</dd></div>)}
                  </dl>
                </CardBody>
              </Card>
              <Card>
                <CardHeader title={t('staff.bank')} description={t('staff.bankHelp')} action={canManage ? <Button size="sm" variant="ghost" onClick={() => setBankOpen(true)}><Landmark />{s.bank ? t('common.edit') : t('school.add')}</Button> : null} />
                <CardBody>
                  {s.bank ? (
                    <dl className="divide-y divide-border text-sm">
                      <div className="flex justify-between py-2"><dt className="text-muted">{t('staff.accountName')}</dt><dd className="font-medium">{s.bank.accountName}</dd></div>
                      <div className="flex justify-between py-2"><dt className="text-muted">{t('staff.accountNumber')}</dt><dd className="font-mono">{s.bank.accountNumber}</dd></div>
                      <div className="flex justify-between py-2"><dt className="text-muted">{t('staff.ifsc')}</dt><dd className="font-mono">{s.bank.ifsc}</dd></div>
                    </dl>
                  ) : <EmptyState title={t('staff.noBank')} />}
                </CardBody>
              </Card>
              <Card className="lg:col-span-2">
                <CardHeader title={t('staff.assignments')} />
                <CardBody>
                  {s.assignments.length === 0 ? <EmptyState title={t('staff.noAssignments')} /> : (
                    <ul className="flex flex-wrap gap-2">
                      {s.assignments.map((a) => <li key={a.id}><Badge tone={a.isClassTeacher ? 'brand' : 'neutral'}>{`${a.className}-${a.sectionName}`}{a.subject ? ` · ${a.subject}` : ''}{a.isClassTeacher ? ` · ${t('academics.classTeacher')}` : ''}</Badge></li>)}
                    </ul>
                  )}
                </CardBody>
              </Card>
            </div>
            {bankOpen ? <BankDialog id={s.id} onClose={() => setBankOpen(false)} /> : null}
          </div>
        ) : null}
      </QueryState>
    </>
  );
}

function BankDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const t = useTranslations();
  const [f, setF] = useState({ accountName: '', accountNumber: '', ifsc: '' });
  const save = useAction(() => ({ path: `/staff/${id}/bank`, method: 'PUT', body: f }), { invalidate: ['staff-member'], success: t('settingsPage.saved'), onSuccess: onClose });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={t('staff.bank')} description={t('staff.bankHelp')} closeLabel={t('common.close')} footer={<Button onClick={() => save.mutate()} loading={save.isPending}>{t('common.save')}</Button>}>
      <div className="grid gap-3">
        <Field label={t('staff.accountName')}><Input value={f.accountName} onChange={(e) => setF({ ...f, accountName: e.target.value })} /></Field>
        <Field label={t('staff.accountNumber')}><Input value={f.accountNumber} inputMode="numeric" autoComplete="off" onChange={(e) => setF({ ...f, accountNumber: e.target.value.replace(/\D/g, '') })} /></Field>
        <Field label={t('staff.ifsc')}><Input value={f.ifsc} maxLength={11} onChange={(e) => setF({ ...f, ifsc: e.target.value.toUpperCase() })} /></Field>
      </div>
    </Dialog>
  );
}
