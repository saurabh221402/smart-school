'use client';

import { Badge, Button, Card, CardBody, CardHeader, DataList, EmptyState, PageHeader, Skeleton, toast } from '@smartschool/ui';
import { useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, Download, FileSpreadsheet, RotateCcw, UploadCloud } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Suspense, useRef, useState } from 'react';
import { QueryState, useErrorMessage } from '@/components/query-state';
import { apiDownload, apiUpload } from '@/lib/api';
import { ddmmyyyy } from '@/lib/people-types';
import { useAction, useScopedQuery } from '@/lib/query';

interface ImportView {
  id: string;
  kind: 'students' | 'staff';
  status: 'validated' | 'imported' | 'undone' | 'failed';
  fileName: string;
  totalRows: number;
  validRows: number;
  importedRows: number;
  errors: Array<{ row: number; column: string; code: string; value?: string }>;
  preview?: Array<{ row: number; name: string; ref: string }>;
  createdAt: string;
  canUndo: boolean;
}

export default function ImportsPage() {
  return (
    <Suspense>
      <Imports />
    </Suspense>
  );
}

/** FR-ONB-03: download template → upload → fix errors → import valid rows → undo within 24 h. */
function Imports() {
  const t = useTranslations();
  const params = useSearchParams();
  const qc = useQueryClient();
  const errorMessage = useErrorMessage();
  const [kind, setKind] = useState<'students' | 'staff'>(params.get('kind') === 'staff' ? 'staff' : 'students');
  const [current, setCurrent] = useState<ImportView | null>(null);
  const [uploading, setUploading] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const history = useScopedQuery<ImportView[]>(['imports'], '/imports');
  const confirm = useAction((id: string) => ({ path: `/imports/${id}/confirm`, method: 'POST' }), {
    invalidate: ['imports', 'students', 'staff', 'classes'],
    success: t('imports.done'),
    onSuccess: (r) => setCurrent(r as ImportView),
  });
  const undo = useAction((id: string) => ({ path: `/imports/${id}/undo`, method: 'POST' }), {
    invalidate: ['imports', 'students', 'staff', 'classes'],
    success: t('imports.undone'),
    onSuccess: (r) => setCurrent((c) => (c?.id === (r as ImportView).id ? (r as ImportView) : c)),
  });

  const upload = async (file: File) => {
    setUploading(true);
    const form = new FormData();
    form.append('file', file);
    try {
      setCurrent(await apiUpload<ImportView>(`/imports?kind=${kind}`, form));
      void qc.invalidateQueries({ queryKey: ['imports'] });
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setUploading(false);
      if (input.current) input.current.value = '';
    }
  };

  const errorText = (e: ImportView['errors'][number]) => t(`imports.errors.${e.code as 'invalid'}`);

  return (
    <>
      <PageHeader title={t('nav.imports')} description={t('imports.description')} />
      <div className="grid gap-5">
        <Card>
          <CardBody className="grid gap-4 pt-5 sm:grid-cols-[1fr_auto] sm:items-center">
            <div className="grid gap-3">
              <div role="tablist" className="inline-flex w-fit rounded-lg border border-border p-1">
                {(['students', 'staff'] as const).map((k) => (
                  <button key={k} role="tab" aria-selected={kind === k} onClick={() => { setKind(k); setCurrent(null); }} className={`rounded-md px-4 py-1.5 text-sm font-medium ${kind === k ? 'bg-brand-soft text-brand' : 'text-muted'}`}>
                    {t(`imports.kinds.${k}`)}
                  </button>
                ))}
              </div>
              <ol className="grid gap-1 text-sm text-muted">
                <li>{t('imports.step1')}</li>
                <li>{t('imports.step2')}</li>
                <li>{t('imports.step3')}</li>
              </ol>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" onClick={() => void apiDownload(`/imports/templates/${kind}`, `smartschool-${kind}-template.xlsx`)}><Download />{t('imports.template')}</Button>
              <input ref={input} type="file" accept=".xlsx,.csv" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f); }} />
              <Button onClick={() => input.current?.click()} loading={uploading}><UploadCloud />{t('imports.upload')}</Button>
            </div>
          </CardBody>
        </Card>

        {current ? (
          <Card>
            <CardHeader
              title={current.fileName}
              description={t('imports.summary', { total: current.totalRows, valid: current.validRows, errors: current.errors.length })}
              action={<Badge tone={current.status === 'imported' ? 'good' : current.status === 'undone' ? 'neutral' : 'brand'}>{t(`imports.statuses.${current.status}`)}</Badge>}
            />
            <CardBody className="grid gap-4">
              {current.status === 'validated' ? (
                <div className="flex flex-col gap-3 rounded-lg bg-surface-2 p-3 sm:flex-row sm:items-center sm:justify-between">
                  <p className="flex items-center gap-2 text-sm">
                    {current.errors.length ? <AlertTriangle className="size-4 text-warning" /> : <CheckCircle2 className="size-4 text-success" />}
                    {current.errors.length ? t('imports.someErrors', { valid: current.validRows }) : t('imports.allValid', { valid: current.validRows })}
                  </p>
                  <Button onClick={() => confirm.mutate(current.id)} loading={confirm.isPending} disabled={current.validRows === 0}>{t('imports.importRows', { n: current.validRows })}</Button>
                </div>
              ) : null}
              {current.canUndo ? (
                <div className="flex items-center justify-between rounded-lg bg-success-soft p-3 text-sm">
                  <span>{t('imports.importedRows', { n: current.importedRows })}</span>
                  <Button size="sm" variant="secondary" onClick={() => { if (window.confirm(t('imports.undoConfirm'))) undo.mutate(current.id); }} loading={undo.isPending}><RotateCcw />{t('imports.undo')}</Button>
                </div>
              ) : null}
              {current.errors.length ? (
                <DataList
                  rows={current.errors.slice(0, 200)}
                  rowKey={(e) => `${e.row}-${e.column}-${e.code}`}
                  columns={[
                    { key: 'row', header: t('imports.row'), align: 'right', cell: (e) => e.row },
                    { key: 'col', header: t('imports.column'), cell: (e) => e.column },
                    { key: 'msg', header: t('imports.problem'), cell: (e) => <span className="text-danger">{errorText(e)}</span> },
                    { key: 'val', header: t('imports.value'), cell: (e) => <span className="font-mono text-xs">{e.value ?? ''}</span> },
                  ]}
                />
              ) : null}
            </CardBody>
          </Card>
        ) : null}

        <Card>
          <CardHeader title={t('imports.history')} />
          <CardBody>
            <QueryState isLoading={history.isLoading} error={history.error} skeleton={<Skeleton className="h-32" />}>
              <DataList
                rows={history.data ?? []}
                rowKey={(r) => r.id}
                empty={<EmptyState icon={<FileSpreadsheet />} title={t('imports.noHistory')} />}
                columns={[
                  { key: 'date', header: t('auditPage.when'), cell: (r) => ddmmyyyy(r.createdAt) },
                  { key: 'file', header: t('imports.file'), cell: (r) => <span className="truncate">{r.fileName}</span> },
                  { key: 'kind', header: t('school.type'), cell: (r) => t(`imports.kinds.${r.kind}`) },
                  { key: 'rows', header: t('imports.rows'), align: 'right', cell: (r) => (r.status === 'validated' ? r.validRows : r.importedRows) },
                  { key: 'status', header: t('students.status'), cell: (r) => <Badge tone={r.status === 'imported' ? 'good' : 'neutral'}>{t(`imports.statuses.${r.status}`)}</Badge> },
                  { key: 'undo', header: '', align: 'right', cell: (r) => (r.canUndo ? <Button size="sm" variant="ghost" onClick={() => { if (window.confirm(t('imports.undoConfirm'))) undo.mutate(r.id); }}>{t('imports.undo')}</Button> : null) },
                ]}
              />
            </QueryState>
          </CardBody>
        </Card>
      </div>
    </>
  );
}
