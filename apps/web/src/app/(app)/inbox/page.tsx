'use client';

import { Badge, Button, Card, EmptyState, PageHeader, Skeleton } from '@smartschool/ui';
import { CalendarClock, Check, ClipboardCheck, Coins, Inbox, X } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { QueryState } from '@/components/query-state';
import { inr } from '@/lib/fees';
import { ddmmyyyy } from '@/lib/people-types';
import { useAction, useScopedQuery } from '@/lib/query';

interface Item { id: string; type: string; entityType: string; entityId: string; payload: Record<string, string | number | null>; createdAt: string }

/** FR-DSH-02 action inbox: one list of what needs this person, actionable inline. */
export default function InboxPage() {
  const t = useTranslations();
  const q = useScopedQuery<Item[]>(['inbox'], '/inbox');
  const opts = { invalidate: ['inbox', 'inbox-count', 'attendance-sections'] };
  const decide = useAction((v: { id: string; decision: 'approve' | 'reject' }) => ({ path: `/attendance/leave-requests/${v.id}/decision`, method: 'POST', body: { decision: v.decision } }), { ...opts, success: t('settingsPage.saved') });
  const decideConcession = useAction((v: { id: string; decision: 'approve' | 'reject' }) => ({ path: `/fees/concessions/${v.id}/decision`, method: 'POST', body: { decision: v.decision } }), { ...opts, success: t('settingsPage.saved') });
  const decideStaff = useAction((v: { id: string; decision: 'approve' | 'reject' }) => ({ path: `/leave/requests/${v.id}/decision`, method: 'POST', body: { decision: v.decision } }), { ...opts, success: t('settingsPage.saved') });
  const dismiss = useAction((id: string) => ({ path: `/inbox/${id}/dismiss`, method: 'POST' }), opts);

  return (
    <>
      <PageHeader title={t('inbox.title')} />
      <QueryState isLoading={q.isLoading} error={q.error} retry={() => void q.refetch()} skeleton={<Skeleton className="h-64" />}>
        {(q.data ?? []).length === 0 ? <EmptyState icon={<Inbox />} title={t('inbox.empty')} /> : null}
        <ul className="grid gap-2">
          {(q.data ?? []).map((item) => (
            <li key={item.id}>
              <Card className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
                <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-brand-soft text-brand">
                  {item.type === 'student_leave' ? <CalendarClock className="size-5" /> : item.type === 'attendance_not_marked' ? <ClipboardCheck className="size-5" /> : item.type === 'low_credits' ? <Coins className="size-5" /> : <Inbox className="size-5" />}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{t.has(`inbox.types.${item.type}` as 'inbox.types.student_leave') ? t(`inbox.types.${item.type}` as 'inbox.types.student_leave', item.payload as Record<string, string>) : item.type}</p>
                  {item.type === 'concession' ? <p className="text-sm text-muted">{`${inr(Number(item.payload.amount ?? 0))} · ${item.payload.reason ?? ''}`}</p> : null}
                  {item.type === 'student_leave' ? (
                    <p className="text-sm text-muted">{`${ddmmyyyy(String(item.payload.from))} → ${ddmmyyyy(String(item.payload.to))} · ${item.payload.reason ?? ''}`}</p>
                  ) : null}
                  <p className="text-xs text-muted">{ddmmyyyy(item.createdAt)}</p>
                </div>
                <div className="flex gap-2">
                  {item.type === 'student_leave' ? (
                    <>
                      <Button size="sm" onClick={() => decide.mutate({ id: item.entityId, decision: 'approve' })} loading={decide.isPending && decide.variables?.id === item.entityId}><Check />{t('common.approve')}</Button>
                      <Button size="sm" variant="secondary" onClick={() => decide.mutate({ id: item.entityId, decision: 'reject' })}><X />{t('common.reject')}</Button>
                    </>
                  ) : item.type === 'concession' ? (
                    <>
                      <Button size="sm" onClick={() => decideConcession.mutate({ id: item.entityId, decision: 'approve' })}><Check />{t('common.approve')}</Button>
                      <Button size="sm" variant="secondary" onClick={() => decideConcession.mutate({ id: item.entityId, decision: 'reject' })}><X />{t('common.reject')}</Button>
                    </>
                  ) : item.type === 'reconciliation_mismatch' ? (
                    <Button size="sm" asChild variant="secondary"><Link href="/fees/day">{t('fees.today')}</Link></Button>
                  ) : item.type === 'attendance_not_marked' ? (
                    <Button size="sm" asChild><Link href={`/attendance/${item.entityId}`}>{t('attendance.markNow')}</Link></Button>
                  ) : item.type === 'staff_leave' ? (
                    <>
                      <Button size="sm" onClick={() => decideStaff.mutate({ id: item.entityId, decision: 'approve' })}><Check />{t('common.approve')}</Button>
                      <Button size="sm" variant="secondary" onClick={() => decideStaff.mutate({ id: item.entityId, decision: 'reject' })}><X />{t('common.reject')}</Button>
                    </>
                  ) : item.type === 'needs_substitute' ? (
                    <Button size="sm" asChild><Link href={`/staff-desk?tab=substitutes&date=${String(item.payload.date)}`}>{t('staffDesk.tabs.substitutes')}</Link></Button>
                  ) : item.type === 'checkin_outside' ? (
                    <Button size="sm" asChild variant="secondary"><Link href="/staff-desk?tab=register">{t('staffDesk.tabs.register')}</Link></Button>
                  ) : item.type === 'ticket' || item.type === 'ticket_escalated' ? (
                    <Button size="sm" asChild><Link href={`/complaints/${item.entityId}`}>{t('complaints.open')}</Link></Button>
                  ) : item.type === 'certificate_request' ? (
                    <Button size="sm" asChild><Link href={`/students/${String(item.payload.studentId)}`}>{t('certRequests.issue')}</Link></Button>
                  ) : item.type === 'enquiry' || item.type === 'enquiry_follow_up' ? (
                    <Button size="sm" asChild><Link href={`/admissions?enquiry=${item.entityId}`}>{t('admissions.openEnquiry')}</Link></Button>
                  ) : item.type === 'admission_application' ? (
                    <Button size="sm" asChild><Link href={`/admissions?tab=applications&application=${item.entityId}`}>{t('admissions.openApplication')}</Link></Button>
                  ) : item.type === 'low_credits' ? (
                    <Button size="sm" asChild variant="secondary"><Link href="/settings">{t('nav.settings')}</Link></Button>
                  ) : null}
                  <Button size="sm" variant="ghost" onClick={() => dismiss.mutate(item.id)}>{t('inbox.dismiss')}</Button>
                </div>
              </Card>
            </li>
          ))}
        </ul>
        {(q.data ?? []).length > 0 ? <p className="mt-3 text-center text-xs text-muted"><Badge>{(q.data ?? []).length}</Badge></p> : null}
      </QueryState>
    </>
  );
}
