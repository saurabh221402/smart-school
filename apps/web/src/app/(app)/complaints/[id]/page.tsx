'use client';

import { Badge, Button, Card, CardBody, PageHeader, Select, Skeleton, Switch, Textarea } from '@smartschool/ui';
import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { QueryState } from '@/components/query-state';
import { useAction, useScopedQuery } from '@/lib/query';

interface Ticket {
  id: string; number: number; category: string; subject: string; description: string; status: string; createdAt: string; slaDueAt: string; escalatedAt: string | null; raisedBy: string; student: string | null; canManage: boolean;
  events: Array<{ id: string; kind: string; body: string | null; status: string | null; internal: boolean; by: string | null; mine: boolean; createdAt: string }>;
}
const tone = (s: string) => (s === 'resolved' || s === 'closed' ? 'good' : s === 'in_progress' ? 'brand' : 'warn') as 'good' | 'brand' | 'warn';
const when = (d: string) => new Date(d).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' });

export default function TicketPage() {
  const t = useTranslations();
  const { id } = useParams<{ id: string }>();
  const q = useScopedQuery<Ticket>(['complaint', id], `/complaints/${id}`);
  const [comment, setComment] = useState('');
  const [internal, setInternal] = useState(false);
  const [status, setStatus] = useState('');
  const save = useAction(() => ({ path: `/complaints/${id}`, method: 'PATCH', body: { ...(comment.trim() ? { comment } : {}), ...(status ? { status } : {}), internal } }), { invalidate: ['complaint', 'complaints'], success: t('common.saved'), onSuccess: () => { setComment(''); setStatus(''); } });
  const d = q.data;
  return (
    <>
      <Button asChild variant="ghost" size="sm" className="mb-2"><Link href="/complaints"><ArrowLeft />{t('complaints.title')}</Link></Button>
      <QueryState isLoading={q.isLoading} error={q.error} skeleton={<Skeleton className="h-96" />}>
        {d ? (
          <>
            <PageHeader title={`#${d.number} · ${d.subject}`} description={[t(`complaints.categories.${d.category as 'other'}`), d.student, d.raisedBy, when(d.createdAt)].filter(Boolean).join(' · ')} actions={<Badge tone={tone(d.status)}>{t(`complaints.status.${d.status as 'open'}`)}</Badge>} />
            <Card className="mb-3"><CardBody className="whitespace-pre-line pt-4 text-sm">{d.description}</CardBody></Card>
            <ol className="mb-4 grid gap-2">
              {d.events.map((e) => (
                <li key={e.id} className={`rounded-md border p-3 text-sm ${e.internal ? 'border-warning/40 bg-warning-soft' : 'border-border'}`}>
                  <p className="text-xs text-muted">{[e.by ?? t('complaints.system'), when(e.createdAt), e.internal ? t('complaints.internal') : null].filter(Boolean).join(' · ')}</p>
                  {e.kind === 'status' ? <p>{t('complaints.statusChanged', { status: t(`complaints.status.${e.status as 'open'}`) })}</p> : e.kind === 'escalation' ? <p>{t('complaints.escalatedNote')}</p> : <p className="whitespace-pre-line">{e.body}</p>}
                </li>
              ))}
            </ol>
            {d.status !== 'closed' || d.canManage ? (
              <Card>
                <CardBody className="grid gap-3 pt-4">
                  <Textarea value={comment} onChange={(e) => setComment(e.target.value)} maxLength={2000} aria-label={t('complaints.reply')} placeholder={t('complaints.reply')} />
                  <div className="flex flex-wrap items-center gap-3">
                    {d.canManage ? (
                      <>
                        <Select value={status} onChange={(e) => setStatus(e.target.value)} aria-label={t('platformPage.status')} className="w-44"><option value="">{t('complaints.keepStatus')}</option>{(['open', 'in_progress', 'resolved', 'closed'] as const).map((s) => <option key={s} value={s}>{t(`complaints.status.${s}`)}</option>)}</Select>
                        <label className="flex items-center gap-2 text-sm"><Switch checked={internal} onCheckedChange={setInternal} aria-label={t('complaints.internal')} />{t('complaints.internal')}</label>
                      </>
                    ) : d.status === 'resolved' ? <Button variant="secondary" size="sm" onClick={() => setStatus('closed')}>{t('complaints.closeIt')}</Button> : null}
                    <Button className="ml-auto" onClick={() => save.mutate()} loading={save.isPending} disabled={!comment.trim() && !status}>{t('staffDesk.send')}</Button>
                  </div>
                </CardBody>
              </Card>
            ) : null}
          </>
        ) : null}
      </QueryState>
    </>
  );
}
