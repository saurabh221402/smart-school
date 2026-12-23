'use client';

import { TICKET_CATEGORIES } from '@smartschool/contracts';
import { Badge, Button, Card, Dialog, EmptyState, Field, Input, PageHeader, Select, Skeleton, Textarea } from '@smartschool/ui';
import { LifeBuoy, Plus } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { QueryState } from '@/components/query-state';
import { can } from '@/lib/nav';
import { ddmmyyyy } from '@/lib/people-types';
import { useAction, useScopedQuery } from '@/lib/query';
import { useShellContext } from '@/lib/use-context';

interface Row { id: string; number: number; category: string; subject: string; status: string; createdAt: string; overdue: boolean; escalated: boolean; raisedBy: string | null }
const statusTone = (s: string) => (s === 'resolved' || s === 'closed' ? 'good' : s === 'in_progress' ? 'brand' : 'warn') as 'good' | 'brand' | 'warn';

/** FR-COM-07 feedback and complaints: parents raise, the office works them with a 48-hour SLA. */
export default function ComplaintsPage() {
  const t = useTranslations();
  const ctx = useShellContext().data;
  const manage = can(ctx, 'complaints.manage');
  const [status, setStatus] = useState(manage ? 'open' : '');
  const q = useScopedQuery<Row[]>(['complaints', manage, status], manage ? `/complaints${status ? `?status=${status}` : ''}` : '/complaints/mine');
  const [raising, setRaising] = useState(false);
  return (
    <>
      <PageHeader title={t('complaints.title')} description={manage ? t('complaints.staffHint') : t('complaints.familyHint')} actions={can(ctx, 'complaints.raise') ? <Button onClick={() => setRaising(true)}><Plus />{t('complaints.new')}</Button> : undefined} />
      {manage ? <div className="mb-3 max-w-xs"><Field label={t('platformPage.status')}><Select value={status} onChange={(e) => setStatus(e.target.value)}><option value="">{t('complaints.all')}</option>{(['open', 'in_progress', 'resolved', 'closed'] as const).map((s) => <option key={s} value={s}>{t(`complaints.status.${s}`)}</option>)}</Select></Field></div> : null}
      {raising ? <RaiseDialog onClose={() => setRaising(false)} /> : null}
      <QueryState isLoading={q.isLoading} error={q.error} skeleton={<Skeleton className="h-64" />}>
        {q.data?.length === 0 ? <EmptyState icon={<LifeBuoy />} title={t('complaints.empty')} /> : null}
        <Card className="divide-y divide-border">
          {q.data?.map((r) => (
            <Link key={r.id} href={`/complaints/${r.id}`} className="flex flex-wrap items-center gap-2 p-4 hover:bg-surface-2">
              <span className="text-sm text-muted">{`#${r.number}`}</span>
              <span className="min-w-0 flex-1 font-medium">{r.subject}<span className="block text-xs font-normal text-muted">{[t(`complaints.categories.${r.category as 'other'}`), r.raisedBy, ddmmyyyy(r.createdAt)].filter(Boolean).join(' · ')}</span></span>
              {r.escalated ? <Badge tone="bad">{t('complaints.escalated')}</Badge> : r.overdue ? <Badge tone="bad">{t('complaints.overdue')}</Badge> : null}
              <Badge tone={statusTone(r.status)}>{t(`complaints.status.${r.status as 'open'}`)}</Badge>
            </Link>
          ))}
        </Card>
      </QueryState>
    </>
  );
}

function RaiseDialog({ onClose }: { onClose: () => void }) {
  const t = useTranslations();
  const kids = useScopedQuery<{ data: Array<{ id: string; name: string }> }>(['students', 'mine'], '/students?limit=20');
  const [f, setF] = useState({ category: 'other', subject: '', description: '', studentId: '' });
  const save = useAction(() => ({ path: '/complaints', method: 'POST', body: { ...f, studentId: f.studentId || kids.data?.data[0]?.id || undefined } }), { invalidate: ['complaints'], success: t('complaints.sent'), onSuccess: onClose });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={t('complaints.new')} description={t('complaints.newHint')} closeLabel={t('common.close')}
      footer={<Button onClick={() => save.mutate()} loading={save.isPending} disabled={f.subject.trim().length < 3 || f.description.trim().length < 5}>{t('staffDesk.send')}</Button>}>
      <div className="grid gap-3">
        {(kids.data?.data.length ?? 0) > 1 ? <Field label={t('nav.children')}><Select value={f.studentId || kids.data!.data[0]!.id} onChange={(e) => setF({ ...f, studentId: e.target.value })}>{kids.data!.data.map((k) => <option key={k.id} value={k.id}>{k.name}</option>)}</Select></Field> : null}
        <Field label={t('complaints.category')}><Select value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>{TICKET_CATEGORIES.map((c) => <option key={c} value={c}>{t(`complaints.categories.${c}`)}</option>)}</Select></Field>
        <Field label={t('complaints.subject')}><Input value={f.subject} onChange={(e) => setF({ ...f, subject: e.target.value })} maxLength={150} /></Field>
        <Field label={t('complaints.description')}><Textarea value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} maxLength={3000} /></Field>
      </div>
    </Dialog>
  );
}
