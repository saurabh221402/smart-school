'use client';

import { LANGUAGE_INFO, LOCALES } from '@smartschool/i18n';
import { Badge, Button, Card, CardBody, CardHeader, EmptyState, Field, Input, PageHeader, Select, Skeleton, Textarea, toast } from '@smartschool/ui';
import { FileText, Plus, Printer, Sparkles, Trash2, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { QueryState, useErrorMessage } from '@/components/query-state';
import { api } from '@/lib/api';
import type { ClassesResponse } from '@/lib/people-types';
import { useAction, useScopedQuery } from '@/lib/query';

type QType = 'mcq' | 'very_short' | 'short' | 'long' | 'case_based';
interface Question { text: string; marks: number; answer?: string }
interface Section { heading: string; instructions?: string; questions: Question[] }
interface PaperRow { id: string; title: string; status: 'draft' | 'final'; aiDrafted: boolean; className: string; subject: string; updatedAt: string }
interface Paper { id: string; title: string; status: 'draft' | 'final'; aiDrafted: boolean; content: { sections: Section[] } }

/** FR-AI-05: draft a question paper from chapters and a blueprint; the teacher edits, finalises and prints it. */
export default function PapersPage() {
  const t = useTranslations();
  const list = useScopedQuery<PaperRow[]>(['papers'], '/ai/papers');
  const [open, setOpen] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  if (open) return <Editor id={open} onClose={() => setOpen(null)} />;
  return (
    <>
      <PageHeader title={t('papers.title')} description={t('papers.description')} actions={<Button onClick={() => setCreating(true)}><Sparkles />{t('papers.new')}</Button>} />
      {creating ? <NewPaper onDone={(id) => { setCreating(false); setOpen(id); }} onCancel={() => setCreating(false)} /> : null}
      <QueryState isLoading={list.isLoading} error={list.error} skeleton={<Skeleton className="h-40" />}>
        {list.data?.length === 0 && !creating ? <EmptyState icon={<FileText />} title={t('papers.none')} /> : null}
        <ul className="grid gap-2">
          {list.data?.map((p) => (
            <li key={p.id}>
              <button type="button" onClick={() => setOpen(p.id)} className="flex w-full items-center gap-3 rounded-lg border border-border bg-surface p-3 text-left hover:border-brand/50">
                <FileText className="size-5 text-muted" />
                <span className="min-w-0 flex-1"><span className="block font-medium">{p.title}</span><span className="block text-xs text-muted">{`${p.className} · ${p.subject}`}</span></span>
                <Badge tone={p.status === 'final' ? 'good' : 'warn'}>{t(`papers.status.${p.status}`)}</Badge>
              </button>
            </li>
          ))}
        </ul>
      </QueryState>
    </>
  );
}

function NewPaper({ onDone, onCancel }: { onDone: (id: string) => void; onCancel: () => void }) {
  const t = useTranslations();
  const errorMessage = useErrorMessage();
  const classes = useScopedQuery<ClassesResponse>(['classes'], '/academics/classes');
  const subjects = useScopedQuery<Array<{ id: string; name: string }>>(['subjects'], '/academics/subjects');
  const [f, setF] = useState({ classId: '', subjectId: '', chapters: '', difficulty: 'mixed', language: 'en', durationMinutes: '60' });
  const [rows, setRows] = useState<Array<{ type: QType; count: string; marks: string }>>([{ type: 'mcq', count: '10', marks: '1' }, { type: 'short', count: '5', marks: '3' }, { type: 'long', count: '3', marks: '5' }]);
  const [busy, setBusy] = useState(false);
  const total = rows.reduce((s, r) => s + (Number(r.count) || 0) * (Number(r.marks) || 0), 0);
  const submit = async () => {
    setBusy(true);
    try {
      const r = await api<{ id: string }>('/ai/papers', { method: 'POST', body: { classId: f.classId, subjectId: f.subjectId, chapters: f.chapters.split('\n').map((x) => x.trim()).filter(Boolean), blueprint: rows.map((r) => ({ type: r.type, count: Number(r.count), marks: Number(r.marks) })), difficulty: f.difficulty, language: f.language, durationMinutes: Number(f.durationMinutes) || 60 } });
      onDone(r.id);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const valid = f.classId && f.subjectId && f.chapters.trim() && rows.every((r) => Number(r.count) > 0 && Number(r.marks) > 0);
  return (
    <Card className="mb-4">
      <CardHeader title={t('papers.new')} description={t('papers.newHelp')} />
      <CardBody className="grid gap-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('papers.class')}><Select value={f.classId} onChange={(e) => setF({ ...f, classId: e.target.value })}><option value="" />{classes.data?.classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>
          <Field label={t('papers.subject')}><Select value={f.subjectId} onChange={(e) => setF({ ...f, subjectId: e.target.value })}><option value="" />{subjects.data?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Field>
        </div>
        <Field label={t('papers.chapters')} hint={t('papers.chaptersHint')}><Textarea value={f.chapters} onChange={(e) => setF({ ...f, chapters: e.target.value })} rows={3} /></Field>
        <p className="text-sm font-medium">{t('papers.blueprint', { total })}</p>
        {rows.map((r, i) => (
          <div key={i} className="grid grid-cols-[1fr_5rem_5rem_auto] items-end gap-2">
            <Field label={t('papers.type')}><Select value={r.type} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, type: e.target.value as QType } : x)))}>{(['mcq', 'very_short', 'short', 'long', 'case_based'] as const).map((k) => <option key={k} value={k}>{t(`papers.types.${k}`)}</option>)}</Select></Field>
            <Field label={t('papers.count')}><Input type="number" min={1} max={30} value={r.count} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, count: e.target.value } : x)))} /></Field>
            <Field label={t('papers.marksEach')}><Input type="number" min={0.5} step="0.5" value={r.marks} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, marks: e.target.value } : x)))} /></Field>
            <Button size="sm" variant="ghost" disabled={rows.length === 1} onClick={() => setRows(rows.filter((_, j) => j !== i))} aria-label={t('common.delete')}><X /></Button>
          </div>
        ))}
        <div><Button size="sm" variant="secondary" disabled={rows.length >= 8} onClick={() => setRows([...rows, { type: 'short', count: '2', marks: '2' }])}><Plus />{t('papers.addRow')}</Button></div>
        <div className="grid grid-cols-3 gap-3">
          <Field label={t('papers.difficulty')}><Select value={f.difficulty} onChange={(e) => setF({ ...f, difficulty: e.target.value })}>{(['easy', 'mixed', 'hard'] as const).map((k) => <option key={k} value={k}>{t(`papers.levels.${k}`)}</option>)}</Select></Field>
          <Field label={t('papers.language')}><Select value={f.language} onChange={(e) => setF({ ...f, language: e.target.value })}>{LOCALES.map((l) => <option key={l} value={l}>{LANGUAGE_INFO[l].native}</option>)}</Select></Field>
          <Field label={t('papers.duration')}><Input type="number" min={15} max={240} value={f.durationMinutes} onChange={(e) => setF({ ...f, durationMinutes: e.target.value })} /></Field>
        </div>
        <div className="flex gap-2"><Button onClick={() => void submit()} loading={busy} disabled={!valid}><Sparkles />{t('papers.generate')}</Button><Button variant="ghost" onClick={onCancel}>{t('common.cancel')}</Button></div>
        {busy ? <p className="text-sm text-muted">{t('papers.wait')}</p> : null}
      </CardBody>
    </Card>
  );
}

function Editor({ id, onClose }: { id: string; onClose: () => void }) {
  const q = useScopedQuery<Paper>(['paper', id], `/ai/papers/${id}`);
  return (
    <QueryState isLoading={q.isLoading} error={q.error} skeleton={<Skeleton className="h-96" />}>
      {q.data ? <EditorForm key={q.dataUpdatedAt} paper={q.data} onClose={onClose} /> : null}
    </QueryState>
  );
}

function EditorForm({ paper, onClose }: { paper: Paper; onClose: () => void }) {
  const t = useTranslations();
  const [title, setTitle] = useState(paper.title);
  const [sections, setSections] = useState<Section[]>(paper.content.sections);
  const [showAnswers, setShowAnswers] = useState(false);
  const setQ = (si: number, qi: number, patch: Partial<Question>) => setSections(sections.map((s, i) => (i === si ? { ...s, questions: s.questions.map((q, j) => (j === qi ? { ...q, ...patch } : q)) } : s)));
  const save = useAction((status: 'draft' | 'final') => ({ path: `/ai/papers/${paper.id}`, method: 'PUT', body: { title, status, content: { sections } } }), { invalidate: ['papers', 'paper'], success: t('common.saved') });
  const total = sections.reduce((s, x) => s + x.questions.reduce((a, q) => a + Number(q.marks || 0), 0), 0);
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2 print:hidden">
        <Button variant="ghost" size="sm" onClick={onClose}>{t('common.back')}</Button>
        {paper.aiDrafted && paper.status === 'draft' ? <Badge tone="warn">{t('papers.aiDraft')}</Badge> : null}
        <span className="flex-1" />
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={showAnswers} onChange={(e) => setShowAnswers(e.target.checked)} className="size-4" />{t('papers.answers')}</label>
        <Button variant="secondary" onClick={() => save.mutate('draft')} loading={save.isPending}>{t('common.save')}</Button>
        <Button onClick={() => save.mutate('final')}>{t('papers.finalise')}</Button>
        <Button variant="secondary" onClick={() => window.print()}><Printer />{t('attendance.print')}</Button>
      </div>
      <Card className="mx-auto max-w-3xl p-5 print:border-0 print:shadow-none">
        <Input value={title} onChange={(e) => setTitle(e.target.value)} className="mb-1 text-lg font-semibold print:border-0" aria-label={t('papers.paperTitle')} />
        <p className="mb-4 text-sm text-muted">{t('papers.maxMarks', { total })}</p>
        {sections.map((s, si) => (
          <section key={si} className="mb-5 grid gap-2">
            <h2 className="font-semibold">{s.heading}</h2>
            {s.instructions ? <p className="text-sm italic text-muted">{s.instructions}</p> : null}
            <ol className="grid gap-3">
              {s.questions.map((q, qi) => (
                <li key={qi} className="grid gap-1">
                  <div className="flex items-start gap-2">
                    <span className="pt-2 text-sm">{`${qi + 1}.`}</span>
                    <Textarea value={q.text} onChange={(e) => setQ(si, qi, { text: e.target.value })} rows={2} className="flex-1 print:border-0" aria-label={t('papers.question', { n: qi + 1 })} />
                    <Input type="number" value={q.marks} onChange={(e) => setQ(si, qi, { marks: Number(e.target.value) })} className="w-16 print:border-0" aria-label={t('papers.marksEach')} />
                    <Button size="sm" variant="ghost" className="print:hidden" onClick={() => setSections(sections.map((x, i) => (i === si ? { ...x, questions: x.questions.filter((_, j) => j !== qi) } : x)))} aria-label={t('common.delete')}><Trash2 /></Button>
                  </div>
                  {showAnswers ? <Textarea value={q.answer ?? ''} onChange={(e) => setQ(si, qi, { answer: e.target.value })} rows={2} className="ml-6 text-xs text-muted" aria-label={t('papers.answers')} /> : null}
                </li>
              ))}
            </ol>
          </section>
        ))}
      </Card>
    </>
  );
}
