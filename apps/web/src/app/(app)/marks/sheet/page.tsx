'use client';

import { Badge, Button, Card, Dialog, Field, Input, PageHeader, Skeleton, Textarea, toast } from '@smartschool/ui';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Lock, Unlock } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { type KeyboardEvent, Suspense, useRef, useState } from 'react';
import { QueryState, useErrorMessage } from '@/components/query-state';
import { api } from '@/lib/api';
import { parseCell } from '@/lib/exams';
import { useAction, useScopedQuery } from '@/lib/query';

interface Row { studentId: string; rollNo: number | null; name: string; admissionNo: string; value: number | null; code: string | null }
interface Sheet { examSubjectId: string; sectionId: string; exam: string; subject: string; className: string; sectionName: string; maxMarks: number; status: 'draft' | 'submitted'; canUnlock: boolean; students: Row[] }

export default function SheetPage() {
  return <Suspense><SheetView /></Suspense>;
}

function SheetView() {
  const t = useTranslations();
  const sp = useSearchParams();
  const examSubjectId = sp.get('examSubjectId') ?? '';
  const sectionId = sp.get('sectionId') ?? '';
  const q = useScopedQuery<Sheet>(['marks-sheet', examSubjectId, sectionId], examSubjectId && sectionId ? `/exams/marks?examSubjectId=${examSubjectId}&sectionId=${sectionId}` : null);
  return (
    <>
      <Button asChild variant="ghost" size="sm" className="mb-2"><Link href="/marks"><ArrowLeft />{t('marks.title')}</Link></Button>
      <QueryState isLoading={q.isLoading} error={q.error} skeleton={<Skeleton className="h-96" />}>
        {q.data ? <Grid key={q.dataUpdatedAt} sheet={q.data} /> : null}
      </QueryState>
    </>
  );
}

/**
 * FR-EXM-03 spreadsheet-like entry: type a mark or AB/EX/ML, Enter or ↓ moves down, ↑ moves up.
 * Values above the maximum are refused before saving. Submit locks the sheet.
 */
function Grid({ sheet }: { sheet: Sheet }) {
  const t = useTranslations();
  const qc = useQueryClient();
  const errorMessage = useErrorMessage();
  const [cells, setCells] = useState<Record<string, string>>(() => Object.fromEntries(sheet.students.map((s) => [s.studentId, s.code ?? (s.value === null ? '' : String(s.value))])));
  const [saving, setSaving] = useState<'draft' | 'submit' | null>(null);
  const [unlocking, setUnlocking] = useState(false);
  const refs = useRef<Array<HTMLInputElement | null>>([]);
  const locked = sheet.status === 'submitted';
  const parsed = sheet.students.map((s) => ({ s, p: parseCell(cells[s.studentId] ?? '') }));
  const invalid = (raw: string) => { const p = parseCell(raw); return p === 'bad' || (p.value !== null && p.value > sheet.maxMarks); };
  const filled = parsed.filter((x) => x.p !== 'bad' && (x.p.value !== null || x.p.code !== null)).length;
  const hasErrors = sheet.students.some((s) => invalid(cells[s.studentId] ?? ''));

  const move = (i: number, d: number) => refs.current[i + d]?.focus();
  const onKey = (i: number) => (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' || e.key === 'ArrowDown') { e.preventDefault(); move(i, 1); }
    if (e.key === 'ArrowUp') { e.preventDefault(); move(i, -1); }
  };

  const save = async (submit: boolean) => {
    if (hasErrors) return;
    if (submit && !window.confirm(t('marks.confirmSubmit'))) return;
    setSaving(submit ? 'submit' : 'draft');
    try {
      const marks = parsed.flatMap(({ s, p }) => (p === 'bad' ? [] : [{ studentId: s.studentId, value: p.value, code: p.code }]));
      await api('/exams/marks', { method: 'PUT', body: { examSubjectId: sheet.examSubjectId, sectionId: sheet.sectionId, marks, submit } });
      toast.success(submit ? t('marks.submitted') : t('common.saved'));
      await qc.invalidateQueries({ queryKey: ['marks-sheet'] });
      void qc.invalidateQueries({ queryKey: ['mark-sheets'] });
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setSaving(null);
    }
  };

  return (
    <>
      <PageHeader
        title={`${sheet.className}-${sheet.sectionName} · ${sheet.subject}`}
        description={t('marks.sheetHint', { exam: sheet.exam, max: sheet.maxMarks })}
        actions={locked ? (
          <div className="flex items-center gap-2">
            <Badge tone="good"><Lock className="mr-1 size-3" />{t('marks.status.submitted')}</Badge>
            {sheet.canUnlock ? <Button variant="secondary" size="sm" onClick={() => setUnlocking(true)}><Unlock />{t('marks.unlock')}</Button> : null}
          </div>
        ) : undefined}
      />
      {unlocking ? <UnlockDialog sheet={sheet} onClose={() => setUnlocking(false)} /> : null}
      <Card className="overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-surface-2 text-left text-xs text-muted">
            <tr><th className="w-14 px-3 py-2">{t('marks.roll')}</th><th className="px-3 py-2">{t('marks.student')}</th><th className="w-32 px-3 py-2">{t('marks.marksOutOf', { max: sheet.maxMarks })}</th></tr>
          </thead>
          <tbody>
            {sheet.students.map((s, i) => {
              const raw = cells[s.studentId] ?? '';
              const bad = invalid(raw);
              return (
                <tr key={s.studentId} className="border-t border-border">
                  <td className="px-3 py-1.5 text-muted">{s.rollNo ?? '–'}</td>
                  <td className="px-3 py-1.5"><span className="font-medium">{s.name}</span><span className="block text-xs text-muted">{s.admissionNo}</span></td>
                  <td className="px-3 py-1.5">
                    <Input
                      ref={(el) => { refs.current[i] = el; }}
                      aria-label={t('marks.markFor', { name: s.name })}
                      aria-invalid={bad || undefined}
                      inputMode="decimal"
                      autoComplete="off"
                      value={raw}
                      disabled={locked}
                      onKeyDown={onKey(i)}
                      onFocus={(e) => e.currentTarget.select()}
                      onChange={(e) => setCells({ ...cells, [s.studentId]: e.target.value })}
                      className={`h-10 text-center tabular-nums ${bad ? 'border-danger text-danger' : ''}`}
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Card>
      <p className="mt-2 text-xs text-muted">{t('marks.codesHint')}</p>
      {!locked ? (
        <div className="sticky bottom-20 mt-4 flex flex-wrap items-center gap-3 rounded-lg border border-border bg-surface p-3 pr-20 shadow-sm md:bottom-4 md:pr-3">
          <span className="text-sm text-muted">{t('marks.filled', { filled, total: sheet.students.length })}</span>
          <div className="ml-auto flex gap-2">
            <Button variant="secondary" onClick={() => void save(false)} loading={saving === 'draft'} disabled={hasErrors || !!saving}>{t('marks.saveDraft')}</Button>
            <Button onClick={() => void save(true)} loading={saving === 'submit'} disabled={hasErrors || !!saving || filled < sheet.students.length}>{t('marks.submit')}</Button>
          </div>
        </div>
      ) : null}
    </>
  );
}

function UnlockDialog({ sheet, onClose }: { sheet: Sheet; onClose: () => void }) {
  const t = useTranslations();
  const [reason, setReason] = useState('');
  const unlock = useAction(() => ({ path: '/exams/marks/unlock', method: 'POST', body: { examSubjectId: sheet.examSubjectId, sectionId: sheet.sectionId, reason } }), { invalidate: ['marks-sheet', 'mark-sheets'], success: t('marks.unlocked'), onSuccess: onClose });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={t('marks.unlock')} description={t('marks.unlockHint')} closeLabel={t('common.close')}
      footer={<Button onClick={() => unlock.mutate()} loading={unlock.isPending} disabled={reason.trim().length < 3}>{t('marks.unlock')}</Button>}>
      <Field label={t('marks.reason')}><Textarea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} /></Field>
    </Dialog>
  );
}
