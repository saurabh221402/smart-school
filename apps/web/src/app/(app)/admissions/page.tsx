'use client';

import { Badge, Button, Card, CardBody, CardHeader, Dialog, EmptyState, Field, Input, PageHeader, Select, Skeleton, Textarea } from '@smartschool/ui';
import { useQueryClient } from '@tanstack/react-query';
import { AlarmClock, Check, Phone, UserPlus, X } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Suspense, useState } from 'react';
import { QueryState } from '@/components/query-state';
import { inr } from '@/lib/fees';
import { ddmmyyyy } from '@/lib/people-types';
import type { ClassesResponse } from '@/lib/people-types';
import { useAction, useScopedQuery } from '@/lib/query';

const STAGES = ['enquiry', 'visit_scheduled', 'application', 'test', 'offer', 'admitted', 'lost'] as const;
const LOST = ['fees', 'distance', 'chose_other_school', 'no_seat', 'no_response', 'other'] as const;
type Stage = (typeof STAGES)[number];
type Tab = 'board' | 'applications' | 'report';
interface Item { id: string; childName: string; classSought: string; guardianName: string; mobile: string; source: string; ownerMembershipId: string | null; nextFollowUpAt: string | null; followUpDue: boolean; lostReason: string | null }
interface Board { stages: Array<{ stage: Stage; items: Item[] }>; owners: Array<{ membershipId: string; name: string }> }
interface Detail extends Item { stage: Stage; email: string | null; message: string | null; wantsVisit: boolean; events: Array<{ id: string; kind: string; fromStage: string | null; toStage: string | null; note: string | null; followUpAt: string | null; at: string; by: string | null }>; applications: Array<{ id: string; number: string; status: string; fee: number }> }
interface AppRow { id: string; number: string; status: string; childName: string; classSought: string; guardianName: string; mobile: string; fee: number; paidAt: string | null; createdAt: string; studentId: string | null }
interface AppDetail { id: string; number: string; status: string; classSought: string; fee: number; paidAt: string | null; data: { child: Record<string, string | undefined>; guardians: Array<{ name: string; relation: string; mobile: string; email?: string }> }; studentId: string | null; comment: string | null }
interface Report { from: string; to: string; sources: Array<{ source: string; enquiries: number; visits: number; applications: number; admitted: number; lost: number; conversionPct: number | null }>; lostReasons: Array<{ reason: string; count: number }> }

const dateTime = (iso: string) => new Date(iso).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });
const localInput = (iso: string | null) => (iso ? new Date(new Date(iso).getTime() + 5.5 * 3600_000).toISOString().slice(0, 16) : '');
const fromLocal = (v: string) => (v ? new Date(`${v}:00+05:30`).toISOString() : null);

export default function AdmissionsPage() {
  return <Suspense><Admissions /></Suspense>;
}

/** FR-ADM-02/03 admissions CRM: drag-and-drop pipeline, follow-ups, online applications and source-wise conversion. */
function Admissions() {
  const t = useTranslations();
  const sp = useSearchParams();
  const [tab, setTab] = useState<Tab>((sp.get('tab') as Tab | null) ?? 'board');
  return (
    <>
      <PageHeader title={t('admissions.title')} description={t('admissions.description')} />
      <div role="tablist" className="mb-4 flex gap-1 overflow-x-auto rounded-lg bg-surface-2 p-1 text-sm">
        {(['board', 'applications', 'report'] as const).map((k) => <button key={k} role="tab" type="button" aria-selected={tab === k} onClick={() => setTab(k)} className={`flex-1 whitespace-nowrap rounded-md px-3 py-2 ${tab === k ? 'bg-surface font-medium shadow-sm' : 'text-muted'}`}>{t(`admissions.tabs.${k}`)}</button>)}
      </div>
      {tab === 'board' ? <BoardView initial={sp.get('enquiry')} /> : tab === 'applications' ? <Applications initial={sp.get('application')} /> : <ReportView />}
    </>
  );
}

// ───────────── board ─────────────

function BoardView({ initial }: { initial: string | null }) {
  const t = useTranslations();
  const qc = useQueryClient();
  const q = useScopedQuery<Board>(['admissions-board'], '/admissions/pipeline');
  const [open, setOpen] = useState<string | null>(initial);
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<Stage | null>(null);
  const [losing, setLosing] = useState<string | null>(null);
  const move = useAction((v: { id: string; stage: Stage; lostReason?: string }) => ({ path: `/admissions/enquiries/${v.id}`, method: 'PATCH', body: { stage: v.stage, lostReason: v.lostReason } }), { invalidate: ['admissions-board', 'admissions-enquiry'] });
  const drop = (stage: Stage) => {
    const id = dragging;
    setDragging(null);
    setOver(null);
    if (!id || stage === 'admitted') return;
    if (stage === 'lost') return setLosing(id);
    // Optimistic: move the card now; the server keeps the history.
    qc.setQueryData<Board>(['admissions-board'], (b) => b && { ...b, stages: b.stages.map((s) => ({ ...s, items: s.stage === stage ? [...s.items, ...b.stages.flatMap((x) => x.items.filter((i) => i.id === id))] : s.items.filter((i) => i.id !== id) })) });
    move.mutate({ id, stage });
  };
  return (
    <QueryState isLoading={q.isLoading} error={q.error} skeleton={<Skeleton className="h-96" />}>
      <p className="mb-3 text-sm text-muted">{t('admissions.dragHelp')}</p>
      <div className="flex gap-3 overflow-x-auto pb-4">
        {q.data?.stages.map((col) => (
          <section key={col.stage} aria-label={t(`admissions.stages.${col.stage}`)}
            onDragOver={(e) => { if (col.stage !== 'admitted') { e.preventDefault(); setOver(col.stage); } }} onDragLeave={() => setOver(null)} onDrop={() => drop(col.stage)}
            className={`flex w-64 shrink-0 flex-col gap-2 rounded-lg bg-surface-2 p-2 ${over === col.stage ? 'ring-2 ring-brand' : ''}`}>
            <h2 className="flex items-center justify-between px-1 text-sm font-semibold">{t(`admissions.stages.${col.stage}`)}<Badge>{String(col.items.length)}</Badge></h2>
            {col.items.map((i) => (
              <button key={i.id} type="button" draggable={col.stage !== 'admitted'} onDragStart={() => setDragging(i.id)} onClick={() => setOpen(i.id)}
                className="grid gap-1 rounded-md border border-border bg-surface p-2 text-left text-sm shadow-sm hover:border-brand">
                <span className="font-medium">{i.childName}</span>
                <span className="text-xs text-muted">{`${t('admissions.classShort', { cls: i.classSought })} · ${t(`admissions.sources.${i.source as 'website'}`)}`}</span>
                {i.nextFollowUpAt ? <span className={`inline-flex items-center gap-1 text-xs ${i.followUpDue ? 'text-danger' : 'text-muted'}`}><AlarmClock className="size-3" />{dateTime(i.nextFollowUpAt)}</span> : null}
                {i.lostReason ? <span className="text-xs text-muted">{t(`admissions.lostReasons.${i.lostReason as 'fees'}`)}</span> : null}
              </button>
            ))}
          </section>
        ))}
      </div>
      {open && q.data ? <EnquiryDialog id={open} owners={q.data.owners} onClose={() => setOpen(null)} /> : null}
      {losing ? <LostDialog onClose={() => setLosing(null)} onPick={(reason) => { move.mutate({ id: losing, stage: 'lost', lostReason: reason }); setLosing(null); }} /> : null}
    </QueryState>
  );
}

function LostDialog({ onClose, onPick }: { onClose: () => void; onPick: (r: string) => void }) {
  const t = useTranslations();
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={t('admissions.lostTitle')} closeLabel={t('common.close')}>
      <div className="grid gap-2">{LOST.map((r) => <Button key={r} variant="secondary" onClick={() => onPick(r)}>{t(`admissions.lostReasons.${r}`)}</Button>)}</div>
    </Dialog>
  );
}

function EnquiryDialog({ id, owners, onClose }: { id: string; owners: Board['owners']; onClose: () => void }) {
  const t = useTranslations();
  const q = useScopedQuery<Detail>(['admissions-enquiry', id], `/admissions/enquiries/${id}`);
  const [note, setNote] = useState('');
  const [kind, setKind] = useState<'note' | 'call' | 'visit'>('call');
  const [lostReason, setLostReason] = useState<string>('');
  const update = useAction((body: Record<string, unknown>) => ({ path: `/admissions/enquiries/${id}`, method: 'PATCH', body }), { invalidate: ['admissions-board', 'admissions-enquiry'], success: t('common.saved') });
  const addNote = useAction((followUp: string | null | undefined) => ({ path: `/admissions/enquiries/${id}/notes`, method: 'POST', body: { kind, note, nextFollowUpAt: followUp } }), { invalidate: ['admissions-board', 'admissions-enquiry'], success: t('common.saved'), onSuccess: () => setNote('') });
  const d = q.data;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={d?.childName ?? ''} description={d ? `${t('admissions.classShort', { cls: d.classSought })} · ${d.guardianName}` : undefined} closeLabel={t('common.close')} className="max-w-2xl">
      <QueryState isLoading={q.isLoading} error={q.error} skeleton={<Skeleton className="h-64" />}>
        {d ? (
          <div className="grid gap-4">
            <div className="flex flex-wrap gap-2 text-sm">
              <Button size="sm" variant="secondary" asChild><a href={`tel:${d.mobile}`}><Phone />{d.mobile}</a></Button>
              <Badge>{t(`admissions.sources.${d.source as 'website'}`)}</Badge>
              {d.wantsVisit ? <Badge tone="good">{t('admissions.wantsVisit')}</Badge> : null}
            </div>
            {d.message ? <p className="rounded-md bg-surface-2 p-3 text-sm">{d.message}</p> : null}
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label={t('admissions.stage')}>
                <Select value={d.stage} disabled={d.stage === 'admitted'} onChange={(e) => { const s = e.target.value as Stage; if (s === 'lost') setLostReason('pick'); else update.mutate({ stage: s }); }}>
                  {STAGES.map((s) => <option key={s} value={s} disabled={s === 'admitted'}>{t(`admissions.stages.${s}`)}</option>)}
                </Select>
              </Field>
              <Field label={t('admissions.owner')}>
                <Select value={d.ownerMembershipId ?? ''} onChange={(e) => update.mutate({ ownerMembershipId: e.target.value || null })}>
                  <option value="">{t('admissions.noOwner')}</option>
                  {owners.map((o) => <option key={o.membershipId} value={o.membershipId}>{o.name}</option>)}
                </Select>
              </Field>
              <Field label={t('admissions.followUp')}><Input type="datetime-local" defaultValue={localInput(d.nextFollowUpAt)} onBlur={(e) => { const v = fromLocal(e.target.value); if (v !== d.nextFollowUpAt) update.mutate({ nextFollowUpAt: v }); }} /></Field>
            </div>
            {lostReason ? (
              <Field label={t('admissions.lostTitle')}>
                <Select value="" onChange={(e) => { if (e.target.value) { update.mutate({ stage: 'lost', lostReason: e.target.value }); setLostReason(''); } }}>
                  <option value="" />
                  {LOST.map((r) => <option key={r} value={r}>{t(`admissions.lostReasons.${r}`)}</option>)}
                </Select>
              </Field>
            ) : null}
            <div className="grid gap-2 rounded-md border border-border p-3">
              <div className="flex gap-1">{(['call', 'visit', 'note'] as const).map((k) => <Button key={k} size="sm" variant={kind === k ? 'primary' : 'ghost'} onClick={() => setKind(k)}>{t(`admissions.kinds.${k}`)}</Button>)}</div>
              <Textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder={t('admissions.notePlaceholder')} maxLength={1000} />
              <div className="flex flex-wrap gap-2">
                <Button size="sm" onClick={() => addNote.mutate(undefined)} disabled={note.trim().length < 2} loading={addNote.isPending}><Check />{t('admissions.saveNote')}</Button>
                <Button size="sm" variant="secondary" onClick={() => addNote.mutate(new Date(Date.now() + 86_400_000).toISOString())} disabled={note.trim().length < 2}><AlarmClock />{t('admissions.saveAndTomorrow')}</Button>
              </div>
            </div>
            {d.applications.length ? (
              <ul className="grid gap-1 text-sm">{d.applications.map((a) => <li key={a.id} className="flex gap-2"><span className="flex-1">{a.number}</span><Badge>{t(`admissions.appStatus.${a.status as 'submitted'}`)}</Badge></li>)}</ul>
            ) : null}
            <ol className="grid gap-2 border-l border-border pl-3 text-sm">
              {d.events.map((e) => (
                <li key={e.id}>
                  <p className="text-xs text-muted">{`${dateTime(e.at)}${e.by ? ` · ${e.by}` : ''}`}</p>
                  <p>
                    {e.kind === 'stage' && e.toStage ? t('admissions.events.stage', { from: e.fromStage ? t(`admissions.stages.${e.fromStage as Stage}`) : '–', to: t(`admissions.stages.${e.toStage as Stage}`) })
                      : e.kind === 'follow_up' ? (e.followUpAt ? t('admissions.events.followUp', { at: dateTime(e.followUpAt) }) : t('admissions.events.followUpCleared'))
                      : t.has(`admissions.events.${e.kind}` as 'admissions.events.owner') ? t(`admissions.events.${e.kind}` as 'admissions.events.owner') : e.kind}
                  </p>
                  {e.note && e.kind !== 'created' ? <p className="text-muted">{e.note}</p> : null}
                </li>
              ))}
            </ol>
          </div>
        ) : null}
      </QueryState>
    </Dialog>
  );
}

// ───────────── applications ─────────────

function Applications({ initial }: { initial: string | null }) {
  const t = useTranslations();
  const [status, setStatus] = useState('submitted');
  const q = useScopedQuery<AppRow[]>(['admissions-apps', status], `/admissions/applications?status=${status}`);
  const [open, setOpen] = useState<string | null>(initial);
  return (
    <div className="grid gap-3">
      <div className="max-w-xs"><Field label={t('platformPage.status')}><Select value={status} onChange={(e) => setStatus(e.target.value)}>{(['submitted', 'pending_payment', 'approved', 'rejected', 'all'] as const).map((k) => <option key={k} value={k}>{t(`admissions.appStatus.${k}`)}</option>)}</Select></Field></div>
      <QueryState isLoading={q.isLoading} error={q.error} skeleton={<Skeleton className="h-48" />}>
        {q.data?.length === 0 ? <EmptyState icon={<UserPlus />} title={t('admissions.noApplications')} body={t('admissions.noApplicationsHelp')} /> : null}
        <Card className="divide-y divide-border">
          {q.data?.map((a) => (
            <button key={a.id} type="button" onClick={() => setOpen(a.id)} className="flex w-full flex-wrap items-center gap-2 p-3 text-left text-sm hover:bg-surface-2">
              <div className="min-w-0 flex-1">
                <p className="font-medium">{`${a.childName} · ${t('admissions.classShort', { cls: a.classSought })}`}</p>
                <p className="text-xs text-muted">{`${a.number} · ${a.guardianName} · ${ddmmyyyy(a.createdAt.slice(0, 10))}`}</p>
              </div>
              {a.fee ? <Badge tone={a.paidAt ? 'good' : 'warn'}>{a.paidAt ? t('admissions.feePaid', { fee: inr(a.fee) }) : t('admissions.feeDue', { fee: inr(a.fee) })}</Badge> : null}
              <Badge>{t(`admissions.appStatus.${a.status as 'submitted'}`)}</Badge>
            </button>
          ))}
        </Card>
      </QueryState>
      {open ? <ApplicationDialog id={open} onClose={() => setOpen(null)} /> : null}
    </div>
  );
}

function ApplicationDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const t = useTranslations();
  const q = useScopedQuery<AppDetail>(['admissions-app', id], `/admissions/applications/${id}`);
  const classes = useScopedQuery<ClassesResponse>(['classes'], '/academics/classes');
  const [sectionId, setSectionId] = useState('');
  const [comment, setComment] = useState('');
  const approve = useAction(() => ({ path: `/admissions/applications/${id}/approve`, method: 'POST', body: { sectionId, comment: comment.trim() || undefined } }), { invalidate: ['admissions-apps', 'admissions-board', 'inbox'], success: t('admissions.approved'), onSuccess: onClose });
  const reject = useAction(() => ({ path: `/admissions/applications/${id}/reject`, method: 'POST', body: { comment } }), { invalidate: ['admissions-apps', 'inbox'], success: t('common.saved'), onSuccess: onClose });
  const a = q.data;
  const cls = classes.data?.classes.find((c) => c.name === a?.classSought);
  const sections = (cls ? [cls] : classes.data?.classes ?? []).flatMap((c) => c.sections.map((s) => ({ id: s.id, label: `${c.name}-${s.name}` })));
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={a ? `${a.data.child.firstName ?? ''} ${a.data.child.lastName ?? ''}` : ''} description={a?.number} closeLabel={t('common.close')} className="max-w-xl"
      footer={a?.status === 'submitted' ? (
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => reject.mutate()} disabled={comment.trim().length < 3} loading={reject.isPending}><X />{t('common.reject')}</Button>
          <Button onClick={() => approve.mutate()} disabled={!sectionId} loading={approve.isPending}><Check />{t('admissions.approveAdmit')}</Button>
        </div>
      ) : undefined}>
      <QueryState isLoading={q.isLoading} error={q.error} skeleton={<Skeleton className="h-48" />}>
        {a ? (
          <div className="grid gap-3 text-sm">
            <dl className="grid grid-cols-2 gap-2">
              <div><dt className="text-xs text-muted">{t('admissions.class')}</dt><dd>{a.classSought}</dd></div>
              <div><dt className="text-xs text-muted">{t('admissions.dob')}</dt><dd>{a.data.child.dob ? ddmmyyyy(a.data.child.dob) : '–'}</dd></div>
              <div><dt className="text-xs text-muted">{t('admissions.previousSchool')}</dt><dd>{a.data.child.previousSchool ?? '–'}</dd></div>
              <div><dt className="text-xs text-muted">{t('admissions.fee')}</dt><dd>{a.fee ? (a.paidAt ? t('admissions.feePaid', { fee: inr(a.fee) }) : t('admissions.feeDue', { fee: inr(a.fee) })) : '–'}</dd></div>
            </dl>
            <ul className="grid gap-1">{a.data.guardians.map((g) => <li key={g.mobile}>{`${g.name} (${g.relation}) · ${g.mobile}${g.email ? ` · ${g.email}` : ''}`}</li>)}</ul>
            {a.status === 'submitted' ? (
              <>
                <Field label={t('admissions.admitTo')}><Select value={sectionId} onChange={(e) => setSectionId(e.target.value)}><option value="" />{sections.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}</Select></Field>
                <Field label={t('admissions.comment')} hint={t('admissions.commentHint')}><Input value={comment} onChange={(e) => setComment(e.target.value)} maxLength={300} /></Field>
              </>
            ) : <Badge>{t(`admissions.appStatus.${a.status as 'submitted'}`)}</Badge>}
            {a.comment ? <p className="text-muted">{a.comment}</p> : null}
          </div>
        ) : null}
      </QueryState>
    </Dialog>
  );
}

// ───────────── report ─────────────

function ReportView() {
  const t = useTranslations();
  const q = useScopedQuery<Report>(['admissions-report'], '/admissions/report');
  return (
    <QueryState isLoading={q.isLoading} error={q.error} skeleton={<Skeleton className="h-48" />}>
      {q.data ? (
        <div className="grid gap-4 lg:grid-cols-[2fr_1fr]">
          <Card>
            <CardHeader title={t('admissions.bySource')} description={`${ddmmyyyy(q.data.from)} – ${ddmmyyyy(q.data.to)}`} />
            <CardBody className="overflow-x-auto">
              <table className="w-full min-w-[480px] text-sm">
                <thead className="text-left text-xs text-muted"><tr><th className="py-2">{t('admissions.source')}</th>{(['enquiries', 'visits', 'applications', 'admitted', 'lost', 'conversion'] as const).map((k) => <th key={k} className="py-2 text-right">{t(`admissions.cols.${k}`)}</th>)}</tr></thead>
                <tbody className="divide-y divide-border">
                  {q.data.sources.map((r) => (
                    <tr key={r.source}>
                      <td className="py-2">{t(`admissions.sources.${r.source as 'website'}`)}</td>
                      {[r.enquiries, r.visits, r.applications, r.admitted, r.lost].map((v, i) => <td key={i} className="py-2 text-right tabular-nums">{v}</td>)}
                      <td className="py-2 text-right font-medium tabular-nums">{r.conversionPct === null ? '–' : `${r.conversionPct}%`}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {q.data.sources.length === 0 ? <p className="py-4 text-sm text-muted">{t('admissions.noData')}</p> : null}
            </CardBody>
          </Card>
          <Card>
            <CardHeader title={t('admissions.whyLost')} />
            <CardBody>
              {q.data.lostReasons.length ? <ul className="grid gap-2 text-sm">{q.data.lostReasons.map((r) => <li key={r.reason} className="flex justify-between"><span>{t(`admissions.lostReasons.${r.reason as 'fees'}`)}</span><span className="tabular-nums">{r.count}</span></li>)}</ul> : <p className="text-sm text-muted">{t('admissions.noData')}</p>}
            </CardBody>
          </Card>
        </div>
      ) : null}
    </QueryState>
  );
}
