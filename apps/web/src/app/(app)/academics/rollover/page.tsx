'use client';

import { Button, Card, CardBody, CardHeader, Field, Input, PageHeader, Select, Skeleton, StatTile, toast } from '@smartschool/ui';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, CalendarPlus } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { useErrorMessage } from '@/components/query-state';
import { api } from '@/lib/api';
import { inr } from '@/lib/fees';
import type { ClassesResponse } from '@/lib/people-types';
import { useScopedQuery } from '@/lib/query';

interface Preview {
  from: { name: string }; to: { name: string };
  classes: number; sections: number; subjectLinks: number; feeStructures: number; promoted: number; detained: number; passedOut: number;
  arrears: { invoices: number; amount: number };
  perClass: Array<{ className: string; students: number; promotedTo: string | null; detained: number; passOut: number }>;
}

function suggest() {
  const now = new Date();
  const y = now.getUTCMonth() >= 3 ? now.getUTCFullYear() + 1 : now.getUTCFullYear();
  return { name: `${y}-${String((y + 1) % 100).padStart(2, '0')}`, startsOn: `${y}-04-01`, endsOn: `${y + 1}-03-31` };
}

/** FR-TEN-03 new academic year: preview counts, mark detained students, then run in one go. */
export default function RolloverPage() {
  const t = useTranslations();
  const router = useRouter();
  const qc = useQueryClient();
  const errorMessage = useErrorMessage();
  const [f, setF] = useState(suggest);
  const [detained, setDetained] = useState<Set<string>>(new Set());
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState('');
  const classes = useScopedQuery<ClassesResponse>(['classes'], '/academics/classes');
  const [sectionId, setSectionId] = useState('');
  const students = useScopedQuery<{ data: Array<{ id: string; name: string; rollNo: number | null }> }>(['students', 'rollover', sectionId], sectionId ? `/students?sectionId=${sectionId}&limit=200` : null);
  const body = { ...f, detainedStudentIds: [...detained] };
  const run = async (kind: 'preview' | 'run') => {
    setBusy(true);
    try {
      if (kind === 'preview') setPreview(await api<Preview>('/academics/rollover/preview', { method: 'POST', body }));
      else {
        const r = await api<{ promoted: number; passedOut: number }>('/academics/rollover', { method: 'POST', body });
        toast.success(t('rollover.done', { promoted: r.promoted, passedOut: r.passedOut }));
        await qc.invalidateQueries();
        router.push('/academics');
      }
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Button asChild variant="ghost" size="sm" className="mb-2"><Link href="/academics"><ArrowLeft />{t('nav.academics')}</Link></Button>
      <PageHeader title={t('rollover.title')} description={t('rollover.description')} />
      <div className="grid gap-4">
        <Card>
          <CardBody className="grid gap-3 pt-4 sm:grid-cols-3">
            <Field label={t('rollover.name')}><Input value={f.name} onChange={(e) => { setF({ ...f, name: e.target.value }); setPreview(null); }} placeholder="2027-28" /></Field>
            <Field label={t('settingsPage.from')}><Input type="date" value={f.startsOn} onChange={(e) => { setF({ ...f, startsOn: e.target.value }); setPreview(null); }} /></Field>
            <Field label={t('settingsPage.to')}><Input type="date" value={f.endsOn} onChange={(e) => { setF({ ...f, endsOn: e.target.value }); setPreview(null); }} /></Field>
          </CardBody>
        </Card>
        <Card>
          <CardHeader title={t('rollover.detainedTitle')} description={t('rollover.detainedHint', { n: detained.size })} />
          <CardBody className="grid gap-3">
            <Field label={t('timetable.section')}><Select value={sectionId} onChange={(e) => setSectionId(e.target.value)}><option value="">{t('rollover.pickSection')}</option>{(classes.data?.classes ?? []).flatMap((c) => c.sections.map((s) => <option key={s.id} value={s.id}>{`${c.name}-${s.name}`}</option>))}</Select></Field>
            {students.isLoading ? <Skeleton className="h-24" /> : (
              <ul className="grid gap-1 sm:grid-cols-2">
                {students.data?.data.map((s) => (
                  <li key={s.id}><label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4" checked={detained.has(s.id)} onChange={(e) => { const n = new Set(detained); if (e.target.checked) n.add(s.id); else n.delete(s.id); setDetained(n); setPreview(null); }} />{`${s.rollNo ?? '–'}. ${s.name}`}</label></li>
                ))}
              </ul>
            )}
          </CardBody>
        </Card>
        <div><Button onClick={() => void run('preview')} loading={busy && !preview}><CalendarPlus />{t('rollover.preview')}</Button></div>
        {preview ? (
          <Card>
            <CardHeader title={t('rollover.previewTitle', { from: preview.from.name, to: preview.to.name })} />
            <CardBody className="grid gap-4">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <StatTile label={t('rollover.promoted')} value={String(preview.promoted)} />
                <StatTile label={t('rollover.detained')} value={String(preview.detained)} />
                <StatTile label={t('rollover.passedOut')} value={String(preview.passedOut)} />
                <StatTile label={t('rollover.arrears')} value={inr(preview.arrears.amount)} sub={t('rollover.arrearsSub', { n: preview.arrears.invoices })} />
              </div>
              <p className="text-sm text-muted">{t('rollover.copies', { classes: preview.classes, sections: preview.sections, structures: preview.feeStructures })}</p>
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-muted"><tr><th className="py-1">{t('exams.class')}</th><th className="py-1 text-right">{t('results.students')}</th><th className="py-1">{t('rollover.goesTo')}</th></tr></thead>
                <tbody>{preview.perClass.map((c) => <tr key={c.className} className="border-t border-border"><td className="py-1.5">{c.className}</td><td className="py-1.5 text-right tabular-nums">{c.students}</td><td className="py-1.5">{c.passOut ? t('rollover.passOut') : c.promotedTo ?? '–'}{c.detained ? ` · ${t('rollover.detainedCount', { n: c.detained })}` : ''}</td></tr>)}</tbody>
              </table>
              <div className="flex flex-wrap items-end gap-2">
                <Field label={t('rollover.confirm', { name: preview.to.name })}><Input value={confirm} onChange={(e) => setConfirm(e.target.value)} /></Field>
                <Button variant="danger" disabled={confirm.trim() !== preview.to.name} loading={busy} onClick={() => void run('run')}>{t('rollover.run')}</Button>
              </div>
            </CardBody>
          </Card>
        ) : null}
      </div>
    </>
  );
}
