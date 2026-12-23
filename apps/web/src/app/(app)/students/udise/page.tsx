'use client';

import { Badge, Button, Card, CardBody, CardHeader, Dialog, EmptyState, Field, Input, PageHeader, Select, Skeleton, StatTile, Switch, toast } from '@smartschool/ui';
import { CheckCircle2, Download, Pencil } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { QueryState, useErrorMessage } from '@/components/query-state';
import { apiDownload } from '@/lib/api';
import type { ClassesResponse } from '@/lib/people-types';
import { useAction, useScopedQuery } from '@/lib/query';

interface Udise { motherTongue?: string; bpl?: boolean; aay?: boolean; ews?: boolean; cwsn?: boolean; impairment?: string; indianNational?: boolean; mediumOfInstruction?: string; heightCm?: number; weightKg?: number }
interface Coverage { students: number; complete: number; byField: Array<{ field: string; count: number }>; incomplete: Array<{ id: string; name: string; className: string | null; missing: string[]; udise: Udise }> }

/** FR-RPT-02 UDISE+ readiness: which mandatory fields are missing, fill the government-only ones, export for the portal. */
export default function UdisePage() {
  const t = useTranslations();
  const errorMessage = useErrorMessage();
  const [classId, setClassId] = useState('');
  const classes = useScopedQuery<ClassesResponse>(['classes'], '/academics/classes');
  const q = useScopedQuery<Coverage>(['udise', classId], `/students/udise${classId ? `?classId=${classId}` : ''}`);
  const [editing, setEditing] = useState<Coverage['incomplete'][number] | null>(null);
  const pct = q.data?.students ? Math.round((q.data.complete / q.data.students) * 100) : 0;
  return (
    <>
      <PageHeader title={t('udise.title')} description={t('udise.description')}
        actions={<Button variant="secondary" onClick={() => void apiDownload(`/students/udise/xlsx${classId ? `?classId=${classId}` : ''}`, 'udise-students.xlsx').catch((e: unknown) => toast.error(errorMessage(e)))}><Download />{t('udise.download')}</Button>} />
      <div className="mb-4 max-w-xs">
        <Select aria-label={t('udise.class')} value={classId} onChange={(e) => setClassId(e.target.value)}>
          <option value="">{t('udise.allClasses')}</option>
          {classes.data?.classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </Select>
      </div>
      <QueryState isLoading={q.isLoading} error={q.error} skeleton={<Skeleton className="h-64" />}>
        {q.data ? (
          <div className="grid gap-4">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <StatTile label={t('udise.students')} value={String(q.data.students)} />
              <StatTile label={t('udise.complete')} value={`${q.data.complete} (${pct}%)`} tone={pct === 100 ? 'good' : pct >= 70 ? 'warn' : 'bad'} />
              <StatTile label={t('udise.incomplete')} value={String(q.data.students - q.data.complete)} />
            </div>
            <p className="text-sm text-muted">{t('udise.aadhaarNote')}</p>
            {q.data.byField.length ? (
              <Card>
                <CardHeader title={t('udise.mostMissing')} />
                <CardBody><ul className="flex flex-wrap gap-2 text-sm">{q.data.byField.map((f) => <li key={f.field}><Badge tone="warn">{`${f.field} · ${f.count}`}</Badge></li>)}</ul></CardBody>
              </Card>
            ) : <EmptyState icon={<CheckCircle2 />} title={t('udise.allComplete')} />}
            {q.data.incomplete.length ? (
              <Card className="divide-y divide-border">
                {q.data.incomplete.map((r) => (
                  <div key={r.id} className="flex flex-wrap items-center gap-2 p-3 text-sm">
                    <div className="min-w-0 flex-1">
                      <Link href={`/students/${r.id}`} className="font-medium hover:underline">{r.name}</Link>
                      <p className="text-xs text-muted">{`${r.className ?? ''} · ${r.missing.join(', ')}`}</p>
                    </div>
                    <Button size="sm" variant="ghost" onClick={() => setEditing(r)}><Pencil />{t('udise.fill')}</Button>
                  </div>
                ))}
              </Card>
            ) : null}
          </div>
        ) : null}
      </QueryState>
      {editing ? <UdiseDialog student={editing} onClose={() => setEditing(null)} /> : null}
    </>
  );
}

function UdiseDialog({ student, onClose }: { student: Coverage['incomplete'][number]; onClose: () => void }) {
  const t = useTranslations();
  const u = student.udise;
  const [f, setF] = useState({ motherTongue: u.motherTongue ?? '', mediumOfInstruction: u.mediumOfInstruction ?? '', impairment: u.impairment ?? '', heightCm: u.heightCm ? String(u.heightCm) : '', weightKg: u.weightKg ? String(u.weightKg) : '' });
  const [flags, setFlags] = useState({ bpl: u.bpl ?? false, aay: u.aay ?? false, ews: u.ews ?? false, cwsn: u.cwsn ?? false, indianNational: u.indianNational ?? true });
  const save = useAction(() => ({
    path: `/students/${student.id}/udise`, method: 'PUT',
    body: { ...flags, motherTongue: f.motherTongue.trim() || undefined, mediumOfInstruction: f.mediumOfInstruction.trim() || undefined, impairment: flags.cwsn ? f.impairment.trim() || undefined : undefined, heightCm: f.heightCm ? Number(f.heightCm) : undefined, weightKg: f.weightKg ? Number(f.weightKg) : undefined },
  }), { invalidate: ['udise'], success: t('common.saved'), onSuccess: onClose });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={student.name} description={t('udise.dialogHelp')} closeLabel={t('common.close')}
      footer={<Button onClick={() => save.mutate()} loading={save.isPending}>{t('common.save')}</Button>}>
      <div className="grid gap-3">
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('udise.fields.motherTongue')}><Input value={f.motherTongue} onChange={(e) => setF({ ...f, motherTongue: e.target.value })} maxLength={40} /></Field>
          <Field label={t('udise.fields.medium')} optionalLabel={t('common.optional')}><Input value={f.mediumOfInstruction} onChange={(e) => setF({ ...f, mediumOfInstruction: e.target.value })} maxLength={40} /></Field>
        </div>
        <div className="grid gap-2">
          {(['bpl', 'aay', 'ews', 'cwsn', 'indianNational'] as const).map((k) => (
            <label key={k} className="flex items-center justify-between gap-3 text-sm">{t(`udise.fields.${k}`)}<Switch checked={flags[k]} onCheckedChange={(v) => setFlags({ ...flags, [k]: v })} aria-label={t(`udise.fields.${k}`)} /></label>
          ))}
        </div>
        {flags.cwsn ? <Field label={t('udise.fields.impairment')}><Input value={f.impairment} onChange={(e) => setF({ ...f, impairment: e.target.value })} maxLength={60} /></Field> : null}
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('udise.fields.height')} optionalLabel={t('common.optional')}><Input inputMode="decimal" value={f.heightCm} onChange={(e) => setF({ ...f, heightCm: e.target.value })} /></Field>
          <Field label={t('udise.fields.weight')} optionalLabel={t('common.optional')}><Input inputMode="decimal" value={f.weightKg} onChange={(e) => setF({ ...f, weightKg: e.target.value })} /></Field>
        </div>
        <p className="text-xs text-muted">{t('udise.profileHint')}</p>
      </div>
    </Dialog>
  );
}
