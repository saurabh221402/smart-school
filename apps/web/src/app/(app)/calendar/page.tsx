'use client';

import { Badge, Button, Card, Dialog, EmptyState, Field, Input, PageHeader, Select, Skeleton, Switch, Textarea } from '@smartschool/ui';
import { CalendarDays, ChevronLeft, ChevronRight, Plus, Trash2 } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { type FormEvent, useState } from 'react';
import { QueryState } from '@/components/query-state';
import { can } from '@/lib/nav';
import { ddmmyyyy, todayIso } from '@/lib/people-types';
import { useAction, useScopedQuery } from '@/lib/query';
import { useShellContext } from '@/lib/use-context';

interface Entry { id: string; kind: 'holiday' | 'event'; type: string; title: string; startsOn: string; endsOn: string; description: string | null }

/** FR-COM-05 branch calendar: holidays, exams, events and PTMs for everyone. */
export default function CalendarPage() {
  const t = useTranslations();
  const format = useFormatter();
  const ctx = useShellContext();
  const [month, setMonth] = useState(todayIso().slice(0, 7));
  const [open, setOpen] = useState(false);
  const first = new Date(`${month}-01T00:00:00Z`);
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0));
  const q = useScopedQuery<Entry[]>(['calendar', month], `/calendar?from=${month}-01&to=${last.toISOString().slice(0, 10)}`);
  const del = useAction((id: string) => ({ path: `/calendar/${id}`, method: 'DELETE' }), { invalidate: ['calendar'] });
  const shift = (n: number) => {
    const d = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + n, 1));
    setMonth(d.toISOString().slice(0, 7));
  };
  const canManage = can(ctx.data, 'academics.manage') && !!ctx.data?.branchId;
  return (
    <>
      <PageHeader title={t('nav.calendar')} actions={canManage ? <Button onClick={() => setOpen(true)}><Plus />{t('calendar.add')}</Button> : null} />
      <div className="mb-4 flex items-center gap-2">
        <Button size="icon" variant="secondary" aria-label={t('common.back')} onClick={() => shift(-1)}><ChevronLeft /></Button>
        <p className="min-w-40 text-center font-semibold">{format.dateTime(first, { month: 'long', year: 'numeric', timeZone: 'UTC' })}</p>
        <Button size="icon" variant="secondary" aria-label={t('common.continue')} onClick={() => shift(1)}><ChevronRight /></Button>
      </div>
      <QueryState isLoading={q.isLoading} error={q.error} skeleton={<Skeleton className="h-64" />}>
        {(q.data ?? []).length === 0 ? <EmptyState icon={<CalendarDays />} title={t('calendar.empty')} /> : null}
        <ul className="grid gap-2">
          {(q.data ?? []).map((e) => (
            <li key={`${e.kind}-${e.id}`}>
              <Card className="flex items-center gap-3 p-3">
                <div className="grid w-14 shrink-0 place-items-center rounded-lg bg-surface-2 py-1.5 text-center">
                  <span className="text-lg font-semibold leading-none">{e.startsOn.slice(8)}</span>
                  <span className="text-[10px] uppercase text-muted">{format.dateTime(new Date(`${e.startsOn}T00:00:00Z`), { weekday: 'short', timeZone: 'UTC' })}</span>
                </div>
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{e.title}</p>
                  <p className="text-xs text-muted">{e.startsOn !== e.endsOn ? `${ddmmyyyy(e.startsOn)} → ${ddmmyyyy(e.endsOn)}` : ''}{e.description ? ` ${e.description}` : ''}</p>
                </div>
                <Badge tone={e.kind === 'holiday' ? 'warn' : e.type === 'exam' ? 'bad' : 'brand'}>{e.kind === 'holiday' ? t(`school.types.${e.type as 'holiday'}`) : t(`calendar.types.${e.type as 'event'}`)}</Badge>
                {canManage && e.kind === 'event' ? <Button size="icon" variant="ghost" aria-label={t('common.delete')} onClick={() => del.mutate(e.id)}><Trash2 /></Button> : null}
              </Card>
            </li>
          ))}
        </ul>
      </QueryState>
      {open ? <AddEvent onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function AddEvent({ onClose }: { onClose: () => void }) {
  const t = useTranslations();
  const [f, setF] = useState({ title: '', type: 'event', startsOn: todayIso(), endsOn: todayIso(), description: '', notify: false });
  const save = useAction(() => ({ path: '/calendar', method: 'POST', body: { ...f, description: f.description || undefined, endsOn: f.endsOn < f.startsOn ? f.startsOn : f.endsOn } }), { invalidate: ['calendar'], success: t('settingsPage.saved'), onSuccess: onClose });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={t('calendar.add')} closeLabel={t('common.close')} footer={<Button form="event-form" type="submit" loading={save.isPending}>{t('common.save')}</Button>}>
      <form id="event-form" className="grid gap-3" onSubmit={(e: FormEvent) => { e.preventDefault(); save.mutate(); }}>
        <Field label={t('notices.title')}><Input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} required minLength={2} /></Field>
        <Field label={t('school.type')}>
          <Select value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>
            {(['event', 'exam', 'ptm', 'meeting', 'other'] as const).map((k) => <option key={k} value={k}>{t(`calendar.types.${k}`)}</option>)}
          </Select>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('settingsPage.from')}><Input type="date" value={f.startsOn} onChange={(e) => setF({ ...f, startsOn: e.target.value })} required /></Field>
          <Field label={t('settingsPage.to')}><Input type="date" value={f.endsOn} onChange={(e) => setF({ ...f, endsOn: e.target.value })} required /></Field>
        </div>
        <Field label={t('calendar.details')} optionalLabel={t('common.optional')}><Textarea value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
        <label className="flex items-center gap-3 text-sm"><Switch checked={f.notify} onCheckedChange={(v) => setF({ ...f, notify: v })} />{t('calendar.notify')}</label>
      </form>
    </Dialog>
  );
}
