'use client';

import { Badge, Button, Card, CardBody, Dialog, EmptyState, Field, Input, PageHeader, Select, Skeleton, Textarea, toast } from '@smartschool/ui';
import { useQueryClient } from '@tanstack/react-query';
import { BookOpenCheck, Paperclip, Plus, Upload } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { type FormEvent, useState } from 'react';
import { QueryState, useErrorMessage } from '@/components/query-state';
import { api, apiUpload } from '@/lib/api';
import { can, scopeOf } from '@/lib/nav';
import { ddmmyyyy, todayIso } from '@/lib/people-types';
import { useScopedQuery } from '@/lib/query';
import { useShellContext } from '@/lib/use-context';

interface StaffRow { id: string; title: string; details: string | null; section: string; subject: string; teacher: string; assignedOn: string; dueOn: string; attachments: number; submitted: number; students: number; allowSubmission: boolean; mine: boolean }
interface FamilyRow { id: string; title: string; details: string | null; subject: string; teacher: string; assignedOn: string; dueOn: string; attachments: number; allowSubmission: boolean; submission: { status: 'submitted' | 'checked' | 'redo'; remark: string | null; files: number } | null }

export default function HomeworkPage() {
  const ctx = useShellContext().data;
  if (!ctx) return <Skeleton className="h-64" />;
  return scopeOf(ctx, 'homework.view') === 'S' ? <Family /> : <Staff canPost={can(ctx, 'homework.manage')} />;
}

async function openFiles(path: string, onError: (e: unknown) => void) {
  try {
    const files = await api<Array<{ url: string }>>(path);
    for (const f of files) window.open(f.url, '_blank', 'noopener');
  } catch (e) {
    onError(e);
  }
}

// ───────────── teachers and principal ─────────────

function Staff({ canPost }: { canPost: boolean }) {
  const t = useTranslations();
  const errorMessage = useErrorMessage();
  const q = useScopedQuery<StaffRow[]>(['homework'], '/homework');
  const [creating, setCreating] = useState(false);
  return (
    <>
      <PageHeader title={t('homework.title')} description={t('homework.description')} actions={canPost ? <Button onClick={() => setCreating(true)}><Plus />{t('homework.new')}</Button> : undefined} />
      {creating ? <NewHomework onClose={() => setCreating(false)} /> : null}
      <QueryState isLoading={q.isLoading} error={q.error} skeleton={<Skeleton className="h-64" />}>
        {q.data?.length === 0 ? <EmptyState icon={<BookOpenCheck />} title={t('homework.empty')} /> : null}
        <ul className="grid gap-2">
          {q.data?.map((h) => (
            <li key={h.id}>
              <Card>
                <CardBody className="grid gap-1 pt-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge>{h.section}</Badge><Badge tone="brand">{h.subject}</Badge>
                    <span className="ml-auto text-xs text-muted">{t('homework.due', { date: ddmmyyyy(h.dueOn) })}</span>
                  </div>
                  <p className="font-medium">{h.title}</p>
                  {h.details ? <p className="whitespace-pre-line text-sm text-muted">{h.details}</p> : null}
                  <div className="mt-1 flex flex-wrap items-center gap-3 text-sm">
                    {h.attachments ? <button type="button" className="inline-flex items-center gap-1 text-brand hover:underline" onClick={() => void openFiles(`/homework/${h.id}/files`, (e) => toast.error(errorMessage(e)))}><Paperclip className="size-4" />{t('homework.attachments', { count: h.attachments })}</button> : null}
                    {h.allowSubmission && canPost ? <Link href={`/homework/${h.id}`} className="text-brand hover:underline">{t('homework.submittedCount', { submitted: h.submitted, students: h.students })}</Link> : null}
                    <span className="ml-auto text-xs text-muted">{h.teacher}</span>
                  </div>
                </CardBody>
              </Card>
            </li>
          ))}
        </ul>
      </QueryState>
    </>
  );
}

function NewHomework({ onClose }: { onClose: () => void }) {
  const t = useTranslations();
  const qc = useQueryClient();
  const errorMessage = useErrorMessage();
  const opts = useScopedQuery<Array<{ sectionId: string; label: string; subjects: Array<{ id: string; name: string }> }>>(['homework-options'], '/homework/options');
  const [sectionId, setSectionId] = useState('');
  const [subjectId, setSubjectId] = useState('');
  const [title, setTitle] = useState('');
  const [details, setDetails] = useState('');
  const [dueOn, setDueOn] = useState(() => { const d = new Date(Date.now() + 86_400_000); return d.toISOString().slice(0, 10); });
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const section = opts.data?.find((o) => o.sectionId === (sectionId || opts.data?.[0]?.sectionId));
  const subject = subjectId && section?.subjects.some((s) => s.id === subjectId) ? subjectId : section?.subjects[0]?.id ?? '';
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!section || !subject) return;
    setBusy(true);
    try {
      const form = new FormData();
      form.set('sectionId', section.sectionId);
      form.set('subjectId', subject);
      form.set('title', title);
      if (details.trim()) form.set('details', details);
      form.set('dueOn', dueOn);
      for (const f of files) form.append('files', f);
      await apiUpload('/homework', form);
      toast.success(t('homework.posted'));
      await qc.invalidateQueries({ queryKey: ['homework'] });
      onClose();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={t('homework.new')} description={t('homework.digestHint')} closeLabel={t('common.close')}
      footer={<Button form="new-hw" type="submit" loading={busy} disabled={!section}>{t('homework.post')}</Button>}>
      <QueryState isLoading={opts.isLoading} error={opts.error}>
        {opts.data?.length === 0 ? <p className="text-sm text-muted">{t('homework.noOptions')}</p> : (
          <form id="new-hw" className="grid gap-3" onSubmit={(e) => void submit(e)}>
            <div className="grid grid-cols-2 gap-3">
              <Field label={t('timetable.section')}><Select value={section?.sectionId ?? ''} onChange={(e) => setSectionId(e.target.value)}>{opts.data?.map((o) => <option key={o.sectionId} value={o.sectionId}>{o.label}</option>)}</Select></Field>
              <Field label={t('marks.subject')}><Select value={subject} onChange={(e) => setSubjectId(e.target.value)}>{section?.subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Field>
            </div>
            <Field label={t('homework.titleLabel')}><Input value={title} onChange={(e) => setTitle(e.target.value)} required minLength={2} maxLength={150} /></Field>
            <Field label={t('homework.details')} optionalLabel={t('common.optional')}><Textarea value={details} onChange={(e) => setDetails(e.target.value)} maxLength={3000} /></Field>
            <Field label={t('homework.dueOn')}><Input type="date" value={dueOn} min={todayIso()} onChange={(e) => setDueOn(e.target.value)} required /></Field>
            <Field label={t('homework.attach')} hint={t('homework.attachHint')} optionalLabel={t('common.optional')}>
              <Input type="file" multiple accept="application/pdf,image/jpeg,image/png" onChange={(e) => setFiles(Array.from(e.target.files ?? []).slice(0, 5))} className="h-auto py-2" />
            </Field>
          </form>
        )}
      </QueryState>
    </Dialog>
  );
}

// ───────────── families ─────────────

function Family() {
  const t = useTranslations();
  const kids = useScopedQuery<{ data: Array<{ id: string; name: string }> }>(['students', 'mine'], '/students?limit=20');
  const [picked, setPicked] = useState<string | null>(null);
  const studentId = picked ?? kids.data?.data[0]?.id ?? null;
  return (
    <>
      <PageHeader title={t('homework.title')} description={t('homework.familyDescription')} />
      {(kids.data?.data.length ?? 0) > 1 ? (
        <div className="mb-4 flex flex-wrap gap-2">{kids.data!.data.map((k) => <button key={k.id} type="button" aria-pressed={k.id === studentId} onClick={() => setPicked(k.id)} className={`min-h-10 rounded-full border px-4 text-sm ${k.id === studentId ? 'border-brand bg-brand-soft text-brand' : 'border-border'}`}>{k.name}</button>)}</div>
      ) : null}
      <QueryState isLoading={kids.isLoading} error={kids.error} skeleton={<Skeleton className="h-64" />}>
        {studentId ? <ChildHomework studentId={studentId} /> : <EmptyState title={t('states.emptyTitle')} />}
      </QueryState>
    </>
  );
}

function ChildHomework({ studentId }: { studentId: string }) {
  const t = useTranslations();
  const errorMessage = useErrorMessage();
  const q = useScopedQuery<FamilyRow[]>(['homework-child', studentId], `/homework/students/${studentId}`);
  const [submitting, setSubmitting] = useState<FamilyRow | null>(null);
  const today = todayIso();
  const tone = (s: FamilyRow['submission']) => (s?.status === 'checked' ? 'good' : s?.status === 'redo' ? 'bad' : s ? 'brand' : undefined);
  return (
    <QueryState isLoading={q.isLoading} error={q.error} skeleton={<Skeleton className="h-64" />}>
      {q.data?.length === 0 ? <EmptyState icon={<BookOpenCheck />} title={t('homework.empty')} /> : null}
      <ul className="grid gap-2">
        {q.data?.map((h) => (
          <li key={h.id}>
            <Card>
              <CardBody className="grid gap-1 pt-4">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone="brand">{h.subject}</Badge>
                  {h.submission ? <Badge tone={tone(h.submission)}>{t(`homework.status.${h.submission.status}`)}</Badge> : h.dueOn < today && h.allowSubmission ? <Badge tone="warn">{t('homework.overdue')}</Badge> : null}
                  <span className="ml-auto text-xs text-muted">{t('homework.due', { date: ddmmyyyy(h.dueOn) })}</span>
                </div>
                <p className="font-medium">{h.title}</p>
                {h.details ? <p className="whitespace-pre-line text-sm text-muted">{h.details}</p> : null}
                {h.submission?.remark ? <p className="text-sm">{t('homework.teacherSays', { remark: h.submission.remark })}</p> : null}
                <div className="mt-1 flex flex-wrap items-center gap-3 text-sm">
                  {h.attachments ? <button type="button" className="inline-flex items-center gap-1 text-brand hover:underline" onClick={() => void openFiles(`/homework/${h.id}/files`, (e) => toast.error(errorMessage(e)))}><Paperclip className="size-4" />{t('homework.attachments', { count: h.attachments })}</button> : null}
                  {h.allowSubmission && h.submission?.status !== 'checked' ? <Button size="sm" variant="secondary" className="ml-auto" onClick={() => setSubmitting(h)}><Upload />{h.submission ? t('homework.resubmit') : t('homework.submit')}</Button> : null}
                </div>
              </CardBody>
            </Card>
          </li>
        ))}
      </ul>
      {submitting ? <SubmitDialog hw={submitting} studentId={studentId} onClose={() => setSubmitting(null)} /> : null}
    </QueryState>
  );
}

function SubmitDialog({ hw, studentId, onClose }: { hw: FamilyRow; studentId: string; onClose: () => void }) {
  const t = useTranslations();
  const qc = useQueryClient();
  const errorMessage = useErrorMessage();
  const [files, setFiles] = useState<File[]>([]);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    try {
      const form = new FormData();
      if (note.trim()) form.set('note', note);
      for (const f of files) form.append('files', f);
      await apiUpload(`/homework/${hw.id}/submissions/${studentId}`, form);
      toast.success(t('homework.submittedToast'));
      await qc.invalidateQueries({ queryKey: ['homework-child'] });
      onClose();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={hw.title} description={t('homework.submitHint')} closeLabel={t('common.close')}
      footer={<Button onClick={() => void submit()} loading={busy} disabled={!files.length && !note.trim()}>{t('homework.submit')}</Button>}>
      <div className="grid gap-3">
        <Field label={t('homework.photos')} hint={t('homework.attachHint')}>
          <Input type="file" multiple accept="image/jpeg,image/png,application/pdf" capture="environment" onChange={(e) => setFiles(Array.from(e.target.files ?? []).slice(0, 5))} className="h-auto py-2" />
        </Field>
        <Field label={t('homework.note')} optionalLabel={t('common.optional')}><Textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} /></Field>
      </div>
    </Dialog>
  );
}
