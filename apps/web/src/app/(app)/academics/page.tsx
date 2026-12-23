'use client';

import { STANDARD_CLASSES } from '@smartschool/contracts';
import { Badge, Button, Card, CardBody, CardHeader, DataList, Dialog, EmptyState, Field, Input, PageHeader, Select, Skeleton } from '@smartschool/ui';
import { BookOpen, Layers, Plus, Sparkles, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { QueryState } from '@/components/query-state';
import type { ClassesResponse, ClassRow } from '@/lib/people-types';
import { useAction, useScopedQuery } from '@/lib/query';

interface Subject { id: string; code: string; name: string; nameHi: string | null; type: 'scholastic' | 'co_scholastic' | 'optional' }
interface Teacher { membershipId: string; name: string; role: string }

/** FR-ACA-01/02 classes, sections, subjects and class teachers. */
export default function AcademicsPage() {
  const t = useTranslations();
  const [tab, setTab] = useState<'classes' | 'subjects'>('classes');
  return (
    <>
      <PageHeader title={t('nav.academics')} description={t('academics.description')} actions={<Button asChild variant="secondary"><Link href="/academics/rollover">{t('rollover.title')}</Link></Button>} />
      <div role="tablist" className="mb-4 inline-flex rounded-lg border border-border bg-surface p-1">
        {(['classes', 'subjects'] as const).map((k) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={`rounded-md px-4 py-1.5 text-sm font-medium ${tab === k ? 'bg-brand-soft text-brand' : 'text-muted hover:text-foreground'}`}>
            {t(`academics.tabs.${k}`)}
          </button>
        ))}
      </div>
      {tab === 'classes' ? <ClassesTab /> : <SubjectsTab />}
    </>
  );
}

function ClassesTab() {
  const t = useTranslations();
  const q = useScopedQuery<ClassesResponse>(['classes'], '/academics/classes');
  const teachers = useScopedQuery<Teacher[]>(['teachers'], '/academics/teachers');
  const [bulkOpen, setBulkOpen] = useState(false);
  const [subjectsFor, setSubjectsFor] = useState<ClassRow | null>(null);
  const assign = useAction((v: { sectionId: string; membershipId: string }) => ({ path: '/academics/assignments', method: 'POST', body: { ...v, isClassTeacher: true } }), { invalidate: ['classes'], success: t('settingsPage.saved') });
  const addSection = useAction((v: { classId: string; name: string }) => ({ path: '/academics/sections', method: 'POST', body: v }), { invalidate: ['classes'] });
  const delSection = useAction((id: string) => ({ path: `/academics/sections/${id}`, method: 'DELETE' }), { invalidate: ['classes'] });
  const classes = q.data?.classes ?? [];

  return (
    <QueryState isLoading={q.isLoading} error={q.error} retry={() => void q.refetch()} skeleton={<Skeleton className="h-96" />}>
      {classes.length === 0 ? (
        <EmptyState icon={<Layers />} title={t('academics.noClasses')} body={t('academics.noClassesHelp')} action={<Button onClick={() => setBulkOpen(true)}><Sparkles />{t('academics.createStandard')}</Button>} />
      ) : (
        <div className="grid gap-3">
          <div className="flex items-center justify-between">
            <p className="text-sm text-muted">{t('academics.yearLabel', { year: q.data?.academicYear.name ?? '' })}</p>
            <Button size="sm" variant="secondary" onClick={() => setBulkOpen(true)}><Plus />{t('academics.addClasses')}</Button>
          </div>
          {classes.map((c) => (
            <Card key={c.id} className="overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
                <div>
                  <p className="font-semibold">{/^\d+$/.test(c.name) ? t('academics.className', { name: c.name }) : c.name}{c.stream !== 'none' ? <Badge className="ml-2" tone="brand">{t(`academics.streams.${c.stream}`)}</Badge> : null}</p>
                  <p className="text-xs text-muted">{c.subjects.length ? c.subjects.map((s) => s.code).join(', ') : t('academics.noSubjects')}</p>
                </div>
                <div className="flex gap-1">
                  <Button size="sm" variant="ghost" onClick={() => setSubjectsFor(c)}><BookOpen />{t('academics.subjects')}</Button>
                  <Button size="sm" variant="ghost" onClick={() => {
                    const next = String.fromCharCode(65 + c.sections.length);
                    addSection.mutate({ classId: c.id, name: next });
                  }}><Plus />{t('academics.addSection')}</Button>
                </div>
              </div>
              <ul className="-mb-px grid sm:grid-cols-2 lg:grid-cols-3">
                {c.sections.map((s) => (
                  <li key={s.id} className="flex items-center gap-3 border-b border-border px-4 py-3 sm:border-r">
                    <span className="grid size-9 place-items-center rounded-lg bg-brand-soft font-semibold text-brand">{s.name}</span>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium tabular-nums">{t('academics.strength', { n: s.students, cap: s.capacity })}</p>
                      <Select
                        aria-label={t('academics.classTeacher')}
                        className="mt-1 h-8 text-xs"
                        value={s.classTeacher?.membershipId ?? ''}
                        onChange={(e) => e.target.value && assign.mutate({ sectionId: s.id, membershipId: e.target.value })}
                      >
                        <option value="">{t('academics.chooseClassTeacher')}</option>
                        {(teachers.data ?? []).map((tc) => <option key={tc.membershipId} value={tc.membershipId}>{tc.name}</option>)}
                      </Select>
                    </div>
                    {s.students === 0 ? <Button size="icon" variant="ghost" aria-label={t('common.delete')} onClick={() => delSection.mutate(s.id)}><Trash2 /></Button> : null}
                  </li>
                ))}
              </ul>
            </Card>
          ))}
        </div>
      )}
      <BulkDialog open={bulkOpen} onOpenChange={setBulkOpen} />
      {subjectsFor ? <ClassSubjectsDialog cls={subjectsFor} onClose={() => setSubjectsFor(null)} /> : null}
    </QueryState>
  );
}

function BulkDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const t = useTranslations();
  const [picked, setPicked] = useState<string[]>(STANDARD_CLASSES.map((c) => c.name));
  const [sections, setSections] = useState('A, B');
  const [streams, setStreams] = useState<string[]>(['science', 'commerce']);
  const create = useAction(
    () => ({ path: '/academics/classes/bulk', method: 'POST', body: { classes: picked, sections: sections.split(',').map((s) => s.trim().toUpperCase()).filter(Boolean), seniorStreams: streams } }),
    { invalidate: ['classes', 'context'], success: t('academics.created'), onSuccess: () => onOpenChange(false) },
  );
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={t('academics.createStandard')} description={t('academics.createStandardHelp')} closeLabel={t('common.close')} footer={<Button onClick={() => create.mutate()} loading={create.isPending} disabled={picked.length === 0}>{t('academics.create')}</Button>}>
      <div className="grid gap-4">
        <div className="flex flex-wrap gap-2">
          {STANDARD_CLASSES.map((c) => {
            const on = picked.includes(c.name);
            return (
              <button key={c.name} type="button" aria-pressed={on} onClick={() => setPicked((p) => (on ? p.filter((x) => x !== c.name) : [...p, c.name]))} className={`rounded-full border px-3 py-1 text-sm ${on ? 'border-brand bg-brand-soft text-brand' : 'border-border text-muted'}`}>
                {c.name}
              </button>
            );
          })}
        </div>
        <Field label={t('academics.sectionsLabel')} hint={t('academics.sectionsHint')}>
          <Input value={sections} onChange={(e) => setSections(e.target.value)} />
        </Field>
        <fieldset className="grid gap-2">
          <legend className="mb-1 text-sm font-medium">{t('academics.seniorStreams')}</legend>
          <div className="flex flex-wrap gap-3">
            {(['science', 'commerce', 'humanities'] as const).map((s) => (
              <label key={s} className="flex items-center gap-2 text-sm">
                <input type="checkbox" className="size-4 accent-[var(--brand)]" checked={streams.includes(s)} onChange={() => setStreams((x) => (x.includes(s) ? x.filter((y) => y !== s) : [...x, s]))} />
                {t(`academics.streams.${s}`)}
              </label>
            ))}
          </div>
        </fieldset>
      </div>
    </Dialog>
  );
}

function ClassSubjectsDialog({ cls, onClose }: { cls: ClassRow; onClose: () => void }) {
  const t = useTranslations();
  const subjects = useScopedQuery<Subject[]>(['subjects'], '/academics/subjects');
  const [picked, setPicked] = useState<Record<string, boolean>>(Object.fromEntries(cls.subjects.map((s) => [s.subjectId, s.isOptional])));
  const save = useAction(() => ({ path: `/academics/classes/${cls.id}/subjects`, method: 'PUT', body: { subjects: Object.entries(picked).map(([subjectId, isOptional]) => ({ subjectId, isOptional })) } }), {
    invalidate: ['classes'],
    success: t('settingsPage.saved'),
    onSuccess: onClose,
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={t('academics.subjectsFor', { name: cls.name })} closeLabel={t('common.close')} footer={<Button onClick={() => save.mutate()} loading={save.isPending}>{t('common.save')}</Button>}>
      <QueryState isLoading={subjects.isLoading} error={subjects.error}>
        {(subjects.data ?? []).length === 0 ? <EmptyState title={t('academics.noSubjectMaster')} /> : null}
        <ul className="grid gap-1">
          {(subjects.data ?? []).map((s) => (
            <li key={s.id} className="flex items-center gap-3 rounded-md px-2 py-1.5 hover:bg-surface-2">
              <input
                type="checkbox"
                id={`s-${s.id}`}
                className="size-4 accent-[var(--brand)]"
                checked={s.id in picked}
                onChange={() => setPicked((p) => { const n = { ...p }; if (s.id in n) delete n[s.id]; else n[s.id] = s.type === 'optional'; return n; })}
              />
              <label htmlFor={`s-${s.id}`} className="flex-1 text-sm">{s.name} <span className="font-mono text-xs text-muted">{s.code}</span></label>
              {s.id in picked ? (
                <label className="flex items-center gap-1 text-xs text-muted">
                  <input type="checkbox" className="accent-[var(--brand)]" checked={picked[s.id]} onChange={(e) => setPicked((p) => ({ ...p, [s.id]: e.target.checked }))} />
                  {t('academics.optional')}
                </label>
              ) : null}
            </li>
          ))}
        </ul>
      </QueryState>
    </Dialog>
  );
}

function SubjectsTab() {
  const t = useTranslations();
  const q = useScopedQuery<Subject[]>(['subjects'], '/academics/subjects');
  const [form, setForm] = useState({ code: '', name: '', type: 'scholastic' });
  const defaults = useAction(() => ({ path: '/academics/subjects/defaults', method: 'POST' }), { invalidate: ['subjects'], success: t('academics.created') });
  const add = useAction(() => ({ path: '/academics/subjects', method: 'POST', body: form }), { invalidate: ['subjects'], onSuccess: () => setForm({ code: '', name: '', type: 'scholastic' }) });
  return (
    <Card>
      <CardHeader title={t('academics.subjects')} action={<Button size="sm" variant="secondary" onClick={() => defaults.mutate()} loading={defaults.isPending}><Sparkles />{t('academics.addCbseSubjects')}</Button>} />
      <CardBody className="grid gap-4">
        <form className="grid gap-3 sm:grid-cols-[8rem_1fr_11rem_auto] sm:items-end" onSubmit={(e) => { e.preventDefault(); add.mutate(); }}>
          <Field label={t('academics.code')}><Input value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })} required maxLength={20} /></Field>
          <Field label={t('academics.subjectName')}><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required /></Field>
          <Field label={t('school.type')}>
            <Select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
              {(['scholastic', 'co_scholastic', 'optional'] as const).map((k) => <option key={k} value={k}>{t(`academics.subjectTypes.${k}`)}</option>)}
            </Select>
          </Field>
          <Button type="submit" loading={add.isPending}><Plus />{t('school.add')}</Button>
        </form>
        <QueryState isLoading={q.isLoading} error={q.error}>
          <DataList
            rows={q.data ?? []}
            rowKey={(s) => s.id}
            empty={<EmptyState icon={<BookOpen />} title={t('academics.noSubjectMaster')} />}
            columns={[
              { key: 'code', header: t('academics.code'), cell: (s) => <span className="font-mono text-xs">{s.code}</span> },
              { key: 'name', header: t('academics.subjectName'), cell: (s) => s.name },
              { key: 'type', header: t('school.type'), cell: (s) => <Badge tone={s.type === 'scholastic' ? 'brand' : 'neutral'}>{t(`academics.subjectTypes.${s.type}`)}</Badge> },
            ]}
          />
        </QueryState>
      </CardBody>
    </Card>
  );
}
