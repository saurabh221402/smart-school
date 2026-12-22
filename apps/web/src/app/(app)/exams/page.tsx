'use client';

import { Badge, Button, Card, CardBody, CardHeader, Dialog, EmptyState, Field, Input, PageHeader, Select, Skeleton, Switch } from '@smartschool/ui';
import { CalendarRange, ClipboardList, Plus } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { type FormEvent, useState } from 'react';
import { QueryState } from '@/components/query-state';
import type { Preset, Scheme, Schemes, TermRow } from '@/lib/exams';
import { useAction, useScopedQuery } from '@/lib/query';

/** FR-EXM-01 assessment structure: copy a CBSE preset, then edit terms, exams and weightages. */
export default function ExamsPage() {
  const t = useTranslations();
  const q = useScopedQuery<Schemes>(['exam-schemes'], '/exams/schemes');
  const [creating, setCreating] = useState(false);
  return (
    <>
      <PageHeader title={t('exams.title')} description={t('exams.description')} actions={<Button onClick={() => setCreating(true)}><Plus />{t('exams.newScheme')}</Button>} />
      {creating && q.data ? <NewScheme data={q.data} onClose={() => setCreating(false)} /> : null}
      <QueryState isLoading={q.isLoading} error={q.error} skeleton={<Skeleton className="h-64" />}>
        {q.data && q.data.schemes.length === 0 ? (
          <EmptyState icon={<ClipboardList />} title={t('exams.emptyTitle')} body={t('exams.emptyBody')} action={<Button onClick={() => setCreating(true)}>{t('exams.newScheme')}</Button>} />
        ) : null}
        <div className="grid gap-4">
          {q.data?.schemes.map((s) => <SchemeCard key={`${s.id}-${s.terms.map((x) => x.weightage).join()}`} scheme={s} classes={q.data!.classes} />)}
        </div>
      </QueryState>
    </>
  );
}

function NewScheme({ data, onClose }: { data: Schemes; onClose: () => void }) {
  const t = useTranslations();
  const presets = useScopedQuery<Preset[]>(['exam-presets'], '/exams/presets');
  const taken = new Set(data.schemes.flatMap((s) => s.classIds));
  const free = data.classes.filter((c) => !taken.has(c.id));
  const [preset, setPreset] = useState('cbse_1_8');
  const [picked, setPicked] = useState<Set<string> | null>(null);
  const suggested = new Set(free.filter((c) => presets.data?.find((p) => p.key === preset)?.classes.includes(c.name)).map((c) => c.id));
  const chosen = picked ?? suggested;
  const create = useAction(() => ({ path: '/exams/schemes', method: 'POST', body: { preset, classIds: [...chosen] } }), { invalidate: ['exam-schemes'], success: t('exams.created'), onSuccess: onClose });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={t('exams.newScheme')} description={t('exams.newSchemeHint')} closeLabel={t('common.close')}
      footer={<Button form="new-scheme" type="submit" loading={create.isPending} disabled={chosen.size === 0}>{t('common.save')}</Button>}>
      <form id="new-scheme" className="grid gap-4" onSubmit={(e: FormEvent) => { e.preventDefault(); create.mutate(); }}>
        <Field label={t('exams.preset')}>
          <Select value={preset} onChange={(e) => { setPreset(e.target.value); setPicked(null); }}>
            {(presets.data ?? []).map((p) => <option key={p.key} value={p.key}>{p.name}</option>)}
          </Select>
        </Field>
        <fieldset className="grid gap-2">
          <legend className="mb-1 text-sm font-medium">{t('exams.classes')}</legend>
          {free.length === 0 ? <p className="text-sm text-muted">{t('exams.noFreeClasses')}</p> : null}
          <div className="flex flex-wrap gap-2">
            {free.map((c) => {
              const on = chosen.has(c.id);
              return (
                <button key={c.id} type="button" aria-pressed={on} onClick={() => { const n = new Set(chosen); if (on) n.delete(c.id); else n.add(c.id); setPicked(n); }}
                  className={`min-h-10 rounded-full border px-3 text-sm ${on ? 'border-brand bg-brand-soft text-brand' : 'border-border'}`}>
                  {c.name}
                </button>
              );
            })}
          </div>
        </fieldset>
      </form>
    </Dialog>
  );
}

function SchemeCard({ scheme, classes }: { scheme: Scheme; classes: Schemes['classes'] }) {
  const t = useTranslations();
  const [terms, setTerms] = useState<TermRow[]>(scheme.terms);
  const [blocks, setBlocks] = useState<string[]>(scheme.blocks);
  const total = terms.reduce((s, x) => s + x.weightage, 0);
  const termOk = (x: TermRow) => x.exams.reduce((s, e) => s + e.weightage, 0) === 100;
  const valid = total === 100 && terms.every(termOk);
  const save = useAction(() => ({ path: `/exams/schemes/${scheme.id}`, method: 'PATCH', body: { blocks, terms: terms.map((x) => ({ id: x.id, name: x.name, weightage: x.weightage, exams: x.exams.map((e) => ({ id: e.id, name: e.name, weightage: e.weightage, maxMarks: e.maxMarks })) })) } }), { invalidate: ['exam-schemes'], success: t('common.saved') });
  const setTerm = (id: string, patch: Partial<TermRow>) => setTerms(terms.map((x) => (x.id === id ? { ...x, ...patch } : x)));
  const setExam = (termId: string, examId: string, patch: Partial<TermRow['exams'][number]>) =>
    setTerms(terms.map((x) => (x.id === termId ? { ...x, exams: x.exams.map((e) => (e.id === examId ? { ...e, ...patch } : e)) } : x)));
  const num = (v: string) => Math.max(0, Math.min(1000, Math.round(Number(v) || 0)));
  return (
    <Card>
      <CardHeader title={scheme.name} description={scheme.gradeScale?.name} action={<div className="flex flex-wrap gap-1">{scheme.classIds.map((id) => <Badge key={id}>{classes.find((c) => c.id === id)?.name}</Badge>)}</div>} />
      <CardBody className="grid gap-4">
        {terms.map((term) => (
          <section key={term.id} className="rounded-lg border border-border p-3">
            <div className="mb-3 grid grid-cols-[1fr_6rem] gap-3">
              <Field label={t('exams.term')}><Input value={term.name} onChange={(e) => setTerm(term.id, { name: e.target.value })} /></Field>
              <Field label={t('exams.weightPct')}><Input type="number" inputMode="numeric" value={term.weightage} onChange={(e) => setTerm(term.id, { weightage: num(e.target.value) })} /></Field>
            </div>
            <div className="grid gap-2">
              <div className="hidden grid-cols-[1fr_6rem_6rem_auto] gap-2 text-xs font-medium text-muted sm:grid">
                <span>{t('exams.exam')}</span><span>{t('exams.weightPct')}</span><span>{t('exams.maxMarks')}</span><span />
              </div>
              {term.exams.map((e) => (
                <div key={e.id} className="grid grid-cols-[1fr_5rem_5rem] items-center gap-2 sm:grid-cols-[1fr_6rem_6rem_auto]">
                  <Input aria-label={t('exams.exam')} value={e.name} onChange={(ev) => setExam(term.id, e.id, { name: ev.target.value })} />
                  <Input aria-label={t('exams.weightPct')} type="number" inputMode="numeric" value={e.weightage} onChange={(ev) => setExam(term.id, e.id, { weightage: num(ev.target.value) })} />
                  <Input aria-label={t('exams.maxMarks')} type="number" inputMode="numeric" value={e.maxMarks} onChange={(ev) => setExam(term.id, e.id, { maxMarks: Math.max(1, num(ev.target.value)) })} />
                  <Button asChild variant="ghost" size="sm" className="col-span-3 justify-self-start sm:col-span-1">
                    <Link href={`/exams/${e.id}`}><CalendarRange />{t('exams.dateSheet')}{e.schedulePublishedAt ? <Badge tone="good" className="ml-1">{t('exams.published')}</Badge> : null}</Link>
                  </Button>
                </div>
              ))}
              {!termOk(term) ? <p className="text-xs text-danger">{t('exams.examWeightsHint')}</p> : null}
            </div>
          </section>
        ))}
        {total !== 100 ? <p className="text-sm text-danger">{t('exams.termWeightsHint', { total })}</p> : null}
        <div className="grid gap-2">
          <p className="text-sm font-medium">{t('exams.blocks')}</p>
          {(['self_assessment', 'peer_feedback'] as const).map((b) => (
            <label key={b} className="flex items-center justify-between gap-3 text-sm">
              <span>{t(`reportCardBlocks.${b}`)}</span>
              <Switch checked={blocks.includes(b)} onCheckedChange={(on) => setBlocks(on ? [...blocks, b] : blocks.filter((x) => x !== b))} aria-label={t(`reportCardBlocks.${b}`)} />
            </label>
          ))}
        </div>
        <div><Button onClick={() => save.mutate()} loading={save.isPending} disabled={!valid}>{t('common.save')}</Button></div>
      </CardBody>
    </Card>
  );
}
