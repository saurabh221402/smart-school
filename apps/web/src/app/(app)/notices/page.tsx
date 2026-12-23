'use client';

import { Badge, Button, Card, Dialog, EmptyState, Field, Input, PageHeader, Select, Skeleton, Textarea } from '@smartschool/ui';
import { AlertTriangle, Megaphone, Plus, Send } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { type FormEvent, useState } from 'react';
import { QueryState } from '@/components/query-state';
import { AiNoticeDraft } from '@/components/ai-notice-draft';
import { aiOn, can, scopeOf } from '@/lib/nav';
import { type ClassesResponse, ddmmyyyy, sectionLabel } from '@/lib/people-types';
import { useAction, useScopedQuery } from '@/lib/query';
import { useShellContext } from '@/lib/use-context';

interface FeedItem { id: string; title: string; body: string; emergency: boolean; sentAt: string; createdByName: string; readAt: string | null }
interface Sent { id: string; title: string; status: string; emergency: boolean; recipientCount: number; readCount: number; createdAt: string; scheduledAt: string | null; channels: string[] }

/** FR-COM-01 notices (feed for everyone, compose and stats for senders) and FR-COM-06 emergency. */
export default function NoticesPage() {
  const t = useTranslations();
  const ctx = useShellContext();
  const canSend = can(ctx.data, 'notices.send') && !!ctx.data?.branchId;
  const canEmergency = canSend && ['owner', 'principal'].includes(ctx.data?.role ?? '');
  const [tab, setTab] = useState<'feed' | 'sent'>('feed');
  const [compose, setCompose] = useState(false);
  const [emergency, setEmergency] = useState(false);
  return (
    <>
      <PageHeader
        title={t('nav.notices')}
        actions={
          <>
            {canEmergency ? <Button variant="danger" onClick={() => setEmergency(true)}><AlertTriangle />{t('notices.emergency')}</Button> : null}
            {canSend ? <Button onClick={() => setCompose(true)}><Plus />{t('notices.new')}</Button> : null}
          </>
        }
      />
      {canSend ? (
        <div role="tablist" className="mb-4 inline-flex rounded-lg border border-border bg-surface p-1">
          {(['feed', 'sent'] as const).map((k) => (
            <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={`rounded-md px-4 py-1.5 text-sm font-medium ${tab === k ? 'bg-brand-soft text-brand' : 'text-muted'}`}>{t(`notices.tabs.${k}`)}</button>
          ))}
        </div>
      ) : null}
      {tab === 'feed' ? <Feed /> : <SentList />}
      {compose ? <Compose onClose={() => setCompose(false)} teacher={scopeOf(ctx.data, 'notices.send') === 'A'} /> : null}
      {emergency ? <Emergency onClose={() => setEmergency(false)} /> : null}
    </>
  );
}

function Feed() {
  const t = useTranslations();
  const q = useScopedQuery<FeedItem[]>(['notice-feed'], '/notices/feed');
  const read = useAction((id: string) => ({ path: `/notices/${id}/read`, method: 'POST' }), { invalidate: ['notice-feed'] });
  return (
    <QueryState isLoading={q.isLoading} error={q.error} skeleton={<Skeleton className="h-64" />}>
      {(q.data ?? []).length === 0 ? <EmptyState icon={<Megaphone />} title={t('notices.noFeed')} /> : null}
      <ul className="grid gap-3">
        {(q.data ?? []).map((n) => (
          <li key={n.id}>
            <Card className={`p-4 ${n.emergency ? 'border-danger' : ''}`} onClick={() => !n.readAt && read.mutate(n.id)}>
              <div className="flex items-start justify-between gap-3">
                <p className="font-semibold">{n.emergency ? <Badge tone="bad" className="mr-2">{t('notices.urgent')}</Badge> : null}{n.title}</p>
                {!n.readAt ? <span className="mt-1.5 size-2 shrink-0 rounded-full bg-brand" aria-label={t('notices.unread')} /> : null}
              </div>
              <p className="mt-2 whitespace-pre-line text-sm">{n.body}</p>
              <p className="mt-2 text-xs text-muted">{`${n.createdByName} · ${ddmmyyyy(n.sentAt)}`}</p>
            </Card>
          </li>
        ))}
      </ul>
    </QueryState>
  );
}

function SentList() {
  const t = useTranslations();
  const q = useScopedQuery<Sent[]>(['notices-sent'], '/notices');
  return (
    <QueryState isLoading={q.isLoading} error={q.error} skeleton={<Skeleton className="h-64" />}>
      {(q.data ?? []).length === 0 ? <EmptyState icon={<Send />} title={t('notices.noSent')} /> : null}
      <ul className="grid gap-2">
        {(q.data ?? []).map((n) => (
          <li key={n.id}>
            <Card className="flex flex-wrap items-center gap-3 p-4">
              <div className="min-w-0 flex-1">
                <p className="font-medium">{n.emergency ? <Badge tone="bad" className="mr-2">{t('notices.urgent')}</Badge> : null}{n.title}</p>
                <p className="text-xs text-muted">{ddmmyyyy(n.scheduledAt ?? n.createdAt)} · {n.channels.map((c) => t(`notices.channels.${c as 'in_app'}`)).join(', ')}</p>
              </div>
              <Badge tone={n.status === 'sent' ? 'good' : 'brand'}>{t(`notices.statuses.${n.status as 'sent'}`)}</Badge>
              <span className="text-sm tabular-nums text-muted">{t('notices.readStats', { read: n.readCount, total: n.recipientCount })}</span>
            </Card>
          </li>
        ))}
      </ul>
    </QueryState>
  );
}

function Compose({ onClose, teacher }: { onClose: () => void; teacher: boolean }) {
  const t = useTranslations();
  const ctx = useShellContext();
  const classes = useScopedQuery<ClassesResponse>(['classes'], '/academics/classes');
  const [f, setF] = useState({ title: '', body: '', titleHi: '', bodyHi: '', onWebsite: false, target: teacher ? '' : 'branch', audience: 'guardians', whatsapp: true, sms: false, schedule: '' });
  const [showHi, setShowHi] = useState(false);
  const send = useAction(
    () => {
      const [type, id] = f.target === 'branch' ? ['branch', ctx.data!.branchId!] : f.target.split(':');
      return {
        path: '/notices',
        method: 'POST',
        body: {
          title: f.title,
          body: f.body,
          ...(f.titleHi.trim() ? { titleHi: f.titleHi, bodyHi: f.bodyHi || undefined } : {}),
          onWebsite: f.onWebsite,
          targets: [{ type, id }],
          audience: f.audience,
          channels: ['in_app', ...(f.whatsapp ? ['whatsapp'] : []), ...(f.sms ? ['sms'] : [])],
          ...(f.schedule ? { scheduledAt: new Date(f.schedule).toISOString() } : {}),
        },
      };
    },
    { invalidate: ['notices-sent', 'notice-feed'], success: t('notices.sentToast'), onSuccess: onClose },
  );
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={t('notices.new')} closeLabel={t('common.close')} footer={<Button form="notice-form" type="submit" loading={send.isPending}><Send />{f.schedule ? t('notices.schedule') : t('notices.send')}</Button>}>
      <form id="notice-form" className="grid gap-3" onSubmit={(e: FormEvent) => { e.preventDefault(); send.mutate(); }}>
        <Field label={t('notices.to')}>
          <Select value={f.target} onChange={(e) => setF({ ...f, target: e.target.value })} required>
            {teacher ? <option value="">{t('students.chooseSection')}</option> : <option value="branch">{t('notices.wholeSchool')}</option>}
            {(classes.data?.classes ?? []).map((c) => (
              <optgroup key={c.id} label={c.name}>
                {!teacher ? <option value={`class:${c.id}`}>{t('notices.allOfClass', { name: c.name })}</option> : null}
                {c.sections.map((s) => <option key={s.id} value={`section:${s.id}`}>{sectionLabel(c, s)}</option>)}
              </optgroup>
            ))}
          </Select>
        </Field>
        {!teacher ? (
          <Field label={t('notices.audience')}>
            <Select value={f.audience} onChange={(e) => setF({ ...f, audience: e.target.value })}>
              {(['guardians', 'staff', 'both'] as const).map((a) => <option key={a} value={a}>{t(`notices.audiences.${a}`)}</option>)}
            </Select>
          </Field>
        ) : null}
        {aiOn(ctx.data, 'ai.notices') ? <AiNoticeDraft onDraft={(d) => setF((cur) => ({ ...cur, title: d.title, body: d.body }))} /> : null}
        <Field label={t('notices.title')}><Input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} required minLength={2} maxLength={150} /></Field>
        <Field label={t('notices.body')}><Textarea value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} required minLength={2} maxLength={4000} /></Field>
        {showHi ? (
          <>
            <Field label={t('notices.titleHi')} optionalLabel={t('common.optional')}><Input lang="hi" value={f.titleHi} onChange={(e) => setF({ ...f, titleHi: e.target.value })} maxLength={150} /></Field>
            <Field label={t('notices.bodyHi')} optionalLabel={t('common.optional')}><Textarea lang="hi" value={f.bodyHi} onChange={(e) => setF({ ...f, bodyHi: e.target.value })} maxLength={4000} /></Field>
          </>
        ) : <Button type="button" variant="link" className="justify-self-start" onClick={() => setShowHi(true)}>{t('notices.addHindi')}</Button>}
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4" checked={f.onWebsite} onChange={(e) => setF({ ...f, onWebsite: e.target.checked })} />{t('notices.onWebsite')}</label>
        <div className="flex flex-wrap gap-4 text-sm">
          <label className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-[var(--brand)]" checked readOnly />{t('notices.channels.in_app')}</label>
          <label className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-[var(--brand)]" checked={f.whatsapp} onChange={(e) => setF({ ...f, whatsapp: e.target.checked })} />{t('notices.channels.whatsapp')}</label>
          <label className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-[var(--brand)]" checked={f.sms} onChange={(e) => setF({ ...f, sms: e.target.checked })} />{t('notices.channels.sms')}</label>
        </div>
        <Field label={t('notices.scheduleAt')} optionalLabel={t('common.optional')}><Input type="datetime-local" value={f.schedule} onChange={(e) => setF({ ...f, schedule: e.target.value })} /></Field>
        <p className="text-xs text-muted">{t('notices.creditsHint')}</p>
      </form>
    </Dialog>
  );
}

function Emergency({ onClose }: { onClose: () => void }) {
  const t = useTranslations();
  const [f, setF] = useState({ title: '', body: '', typed: '' });
  const word = t('notices.confirmWord');
  const send = useAction(() => ({ path: '/notices/emergency', method: 'POST', body: { title: f.title, body: f.body, confirm: true } }), { invalidate: ['notices-sent', 'notice-feed'], success: t('notices.emergencySent'), onSuccess: onClose });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={t('notices.emergency')} description={t('notices.emergencyHelp')} closeLabel={t('common.close')} footer={<Button variant="danger" disabled={f.typed.trim().toUpperCase() !== word.toUpperCase()} loading={send.isPending} onClick={() => send.mutate()}><AlertTriangle />{t('notices.sendToAll')}</Button>}>
      <div className="grid gap-3">
        <Field label={t('notices.title')}><Input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
        <Field label={t('notices.body')}><Textarea value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} maxLength={1000} /></Field>
        <Field label={t('notices.typeToConfirm', { word })}><Input value={f.typed} onChange={(e) => setF({ ...f, typed: e.target.value })} autoComplete="off" /></Field>
      </div>
    </Dialog>
  );
}
