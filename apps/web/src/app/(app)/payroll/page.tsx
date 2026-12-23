'use client';

import { Badge, Button, Card, CardBody, CardHeader, Dialog, EmptyState, Field, Input, PageHeader, Select, Skeleton, toast } from '@smartschool/ui';
import { Download, FileText, Lock, Pencil, Plus, RefreshCw, Trash2, Wallet, X } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { QueryState, useErrorMessage } from '@/components/query-state';
import { api, apiDownload } from '@/lib/api';
import { inr, toPaise } from '@/lib/fees';
import { todayIso } from '@/lib/people-types';
import { useAction, useScopedQuery } from '@/lib/query';

type Tab = 'runs' | 'salaries' | 'structures';
type Calc = 'fixed' | 'percent_basic' | 'percent_gross';
interface Component { code: string; name: string; kind: 'earning' | 'deduction'; calc: Calc; value: number; cap?: number | null; maxGross?: number | null }
interface Structures { defaults: Component[]; structures: Array<{ id: string; name: string; components: Component[]; staff: number }> }
interface StaffRow { staffId: string; name: string; employeeCode: string; designation: string | null; bankLast4: string | null; salary: { structureId: string; monthlyBasic: number; overrides: Record<string, number> } | null }
interface RunRow { id: string; month: string; status: 'draft' | 'locked'; staff: number; gross: number; deductions: number; net: number }
interface RunDetail extends RunRow { payslips: Array<{ id: string; staffId: string; name: string; employeeCode: string; designation: string | null; hasBank: boolean; number: string | null; lopDays: number; lopAuto: number; arrears: number; gross: number; deductions: number; net: number; note: string | null }> }

const monthName = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const rupees = (paise: number) => (paise / 100).toString();

/** FR-PAY-01..02 payroll desk: monthly runs, staff salaries and salary structures. */
export default function PayrollPage() {
  const t = useTranslations();
  const [tab, setTab] = useState<Tab>('runs');
  return (
    <>
      <PageHeader title={t('payroll.title')} description={t('payroll.description')} />
      <div role="tablist" className="mb-4 flex gap-1 overflow-x-auto rounded-lg bg-surface-2 p-1 text-sm">
        {(['runs', 'salaries', 'structures'] as const).map((k) => <button key={k} role="tab" type="button" aria-selected={tab === k} onClick={() => setTab(k)} className={`flex-1 whitespace-nowrap rounded-md px-3 py-2 ${tab === k ? 'bg-surface font-medium shadow-sm' : 'text-muted'}`}>{t(`payroll.tabs.${k}`)}</button>)}
      </div>
      {tab === 'runs' ? <Runs /> : tab === 'salaries' ? <Salaries /> : <StructuresTab />}
    </>
  );
}

// ───────────── runs ─────────────

function Runs() {
  const t = useTranslations();
  const q = useScopedQuery<RunRow[]>(['payroll-runs'], '/payroll/runs');
  const [month, setMonth] = useState(todayIso().slice(0, 7));
  const [open, setOpen] = useState<string | null>(null);
  const create = useAction(() => ({ path: '/payroll/runs', method: 'POST', body: { month } }), { invalidate: ['payroll-runs'], onSuccess: (r) => setOpen((r as { id: string }).id) });
  return (
    <div className="grid gap-4">
      <Card className="flex flex-wrap items-end gap-3 p-4">
        <Field label={t('payroll.month')}><Input type="month" value={month} max={todayIso().slice(0, 7)} onChange={(e) => setMonth(e.target.value)} /></Field>
        <Button onClick={() => create.mutate()} loading={create.isPending} disabled={!month}><Plus />{t('payroll.runMonth')}</Button>
      </Card>
      <QueryState isLoading={q.isLoading} error={q.error} skeleton={<Skeleton className="h-40" />}>
        {q.data?.length === 0 ? <EmptyState icon={<Wallet />} title={t('payroll.noRuns')} body={t('payroll.noRunsHelp')} /> : null}
        <ul className="grid gap-3">
          {q.data?.map((r) => (
            <li key={r.id}>
              <Card>
                <button type="button" className="flex w-full flex-wrap items-center gap-3 p-4 text-left" onClick={() => setOpen(open === r.id ? null : r.id)} aria-expanded={open === r.id}>
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold">{monthName(r.month)}</p>
                    <p className="text-xs text-muted">{t('payroll.runLine', { staff: r.staff, gross: inr(r.gross), deductions: inr(r.deductions) })}</p>
                  </div>
                  <span className="font-semibold tabular-nums">{inr(r.net)}</span>
                  <Badge tone={r.status === 'locked' ? 'good' : 'warn'}>{t(`payroll.status.${r.status}`)}</Badge>
                </button>
                {open === r.id ? <RunDetailView id={r.id} onDeleted={() => setOpen(null)} /> : null}
              </Card>
            </li>
          ))}
        </ul>
      </QueryState>
    </div>
  );
}

function RunDetailView({ id, onDeleted }: { id: string; onDeleted: () => void }) {
  const t = useTranslations();
  const errorMessage = useErrorMessage();
  const q = useScopedQuery<RunDetail>(['payroll-run', id], `/payroll/runs/${id}`);
  const [editing, setEditing] = useState<RunDetail['payslips'][number] | null>(null);
  const [confirmLock, setConfirmLock] = useState(false);
  const recompute = useAction(() => ({ path: `/payroll/runs/${id}/recompute`, method: 'POST' }), { invalidate: ['payroll-run', 'payroll-runs'], success: t('payroll.recomputed') });
  const lock = useAction(() => ({ path: `/payroll/runs/${id}/lock`, method: 'POST' }), { invalidate: ['payroll-run', 'payroll-runs'], success: t('payroll.locked'), onSuccess: () => setConfirmLock(false) });
  const remove = useAction(() => ({ path: `/payroll/runs/${id}`, method: 'DELETE' }), { invalidate: ['payroll-runs'], onSuccess: onDeleted });
  const download = async (month: string) => {
    try {
      const { missing } = await api<{ missing: string[] }>(`/payroll/runs/${id}/bank-file/missing`);
      await apiDownload(`/payroll/runs/${id}/bank-file`, `salary-${month}.csv`);
      if (missing.length) toast.warning(t('payroll.missingBank', { names: missing.join(', ') }));
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  const r = q.data;
  return (
    <CardBody className="grid gap-3 border-t border-border pt-4">
      <QueryState isLoading={q.isLoading} error={q.error} skeleton={<Skeleton className="h-40" />}>
        {r ? (
          <>
            <div className="flex flex-wrap gap-2">
              {r.status === 'draft' ? (
                <>
                  <Button size="sm" variant="secondary" onClick={() => recompute.mutate()} loading={recompute.isPending}><RefreshCw />{t('payroll.recompute')}</Button>
                  <Button size="sm" onClick={() => setConfirmLock(true)}><Lock />{t('payroll.lock')}</Button>
                  <Button size="sm" variant="ghost" onClick={() => remove.mutate()} loading={remove.isPending}><Trash2 />{t('payroll.deleteDraft')}</Button>
                </>
              ) : (
                <Button size="sm" variant="secondary" onClick={() => void download(r.month)}><Download />{t('payroll.bankFile')}</Button>
              )}
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[560px] text-sm">
                <thead className="text-left text-xs text-muted">
                  <tr><th className="py-2">{t('payroll.staff')}</th><th className="py-2 text-right">{t('payroll.lopDays')}</th><th className="py-2 text-right">{t('payroll.gross')}</th><th className="py-2 text-right">{t('payroll.deductions')}</th><th className="py-2 text-right">{t('payroll.net')}</th><th /></tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {r.payslips.map((s) => (
                    <tr key={s.id}>
                      <td className="py-2">
                        <p className="font-medium">{s.name}</p>
                        <p className="text-xs text-muted">{[s.employeeCode, s.number, s.hasBank ? null : t('payroll.noBank')].filter(Boolean).join(' · ')}</p>
                        {s.note ? <p className="text-xs text-muted">{s.note}</p> : null}
                      </td>
                      <td className="py-2 text-right tabular-nums">{s.lopDays !== s.lopAuto ? <span title={t('payroll.autoWas', { days: s.lopAuto })}>{`${s.lopDays}*`}</span> : s.lopDays}</td>
                      <td className="py-2 text-right tabular-nums">{inr(s.gross)}</td>
                      <td className="py-2 text-right tabular-nums">{inr(s.deductions)}</td>
                      <td className="py-2 text-right font-medium tabular-nums">{inr(s.net)}</td>
                      <td className="py-2 text-right">
                        {r.status === 'draft' ? <Button size="sm" variant="ghost" onClick={() => setEditing(s)} aria-label={t('common.edit')}><Pencil /></Button> : null}
                        <Button size="sm" variant="ghost" asChild><Link href={`/payslips/${s.id}`} aria-label={t('payroll.viewSlip')}><FileText /></Link></Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        ) : null}
      </QueryState>
      {editing ? <EditSlip runId={id} slip={editing} onClose={() => setEditing(null)} /> : null}
      {confirmLock && r ? (
        <Dialog open onOpenChange={(o) => !o && setConfirmLock(false)} title={t('payroll.lockTitle', { month: monthName(r.month) })} description={t('payroll.lockHelp')} closeLabel={t('common.close')}
          footer={<Button onClick={() => lock.mutate()} loading={lock.isPending}><Lock />{t('payroll.lockConfirm', { net: inr(r.net) })}</Button>}>
          <p className="text-sm">{t('payroll.runLine', { staff: r.payslips.length, gross: inr(r.gross), deductions: inr(r.deductions) })}</p>
        </Dialog>
      ) : null}
    </CardBody>
  );
}

function EditSlip({ runId, slip, onClose }: { runId: string; slip: RunDetail['payslips'][number]; onClose: () => void }) {
  const t = useTranslations();
  const [lop, setLop] = useState(String(slip.lopDays));
  const [note, setNote] = useState(slip.note ?? '');
  const save = useAction(() => ({ path: `/payroll/runs/${runId}/payslips/${slip.id}`, method: 'PATCH', body: { lopDays: Number(lop), note: note.trim() || undefined } }), { invalidate: ['payroll-run', 'payroll-runs'], success: t('common.saved'), onSuccess: onClose });
  const valid = Number(lop) >= 0 && Number(lop) * 2 === Math.round(Number(lop) * 2);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={slip.name} description={t('payroll.autoWas', { days: slip.lopAuto })} closeLabel={t('common.close')}
      footer={<Button onClick={() => save.mutate()} loading={save.isPending} disabled={!valid}>{t('common.save')}</Button>}>
      <div className="grid gap-3">
        <Field label={t('payroll.lopDays')} hint={t('payroll.lopHelp')}><Input type="number" inputMode="decimal" min={0} max={31} step="0.5" value={lop} onChange={(e) => setLop(e.target.value)} /></Field>
        <Field label={t('payroll.note')}><Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} /></Field>
      </div>
    </Dialog>
  );
}

// ───────────── salaries ─────────────

function Salaries() {
  const t = useTranslations();
  const staff = useScopedQuery<StaffRow[]>(['payroll-staff'], '/payroll/staff');
  const st = useScopedQuery<Structures>(['payroll-structures'], '/payroll/structures');
  const [editing, setEditing] = useState<StaffRow | null>(null);
  const [adjusting, setAdjusting] = useState(false);
  return (
    <div className="grid gap-3">
      <div className="flex justify-end"><Button variant="secondary" onClick={() => setAdjusting(true)}><Plus />{t('payroll.adjustment')}</Button></div>
      <QueryState isLoading={staff.isLoading || st.isLoading} error={staff.error ?? st.error} skeleton={<Skeleton className="h-48" />}>
        {st.data?.structures.length === 0 ? <EmptyState title={t('payroll.needStructure')} /> : null}
        <Card className="divide-y divide-border">
          {staff.data?.map((s) => (
            <div key={s.staffId} className="flex flex-wrap items-center gap-2 p-3">
              <div className="min-w-0 flex-1">
                <p className="font-medium">{s.name}</p>
                <p className="text-xs text-muted">{[s.employeeCode, s.designation, s.bankLast4 ? `•••• ${s.bankLast4}` : t('payroll.noBank')].filter(Boolean).join(' · ')}</p>
              </div>
              {s.salary ? <span className="text-sm tabular-nums">{t('payroll.basicLine', { amount: inr(s.salary.monthlyBasic), structure: st.data?.structures.find((x) => x.id === s.salary!.structureId)?.name ?? '' })}</span> : <Badge tone="warn">{t('payroll.noSalary')}</Badge>}
              <Button size="sm" variant="ghost" disabled={!st.data?.structures.length} onClick={() => setEditing(s)} aria-label={t('common.edit')}><Pencil /></Button>
            </div>
          ))}
        </Card>
      </QueryState>
      {editing && st.data ? <SalaryDialog row={editing} structures={st.data.structures} onClose={() => setEditing(null)} /> : null}
      {adjusting && staff.data ? <AdjustDialog staff={staff.data} onClose={() => setAdjusting(false)} /> : null}
    </div>
  );
}

function SalaryDialog({ row, structures, onClose }: { row: StaffRow; structures: Structures['structures']; onClose: () => void }) {
  const t = useTranslations();
  const [structureId, setStructureId] = useState(row.salary?.structureId ?? structures[0]!.id);
  const [basic, setBasic] = useState(row.salary ? rupees(row.salary.monthlyBasic) : '');
  const [overrides, setOverrides] = useState<Record<string, string>>(Object.fromEntries(Object.entries(row.salary?.overrides ?? {}).map(([k, v]) => [k, rupees(v)])));
  const fixed = structures.find((s) => s.id === structureId)?.components.filter((c) => c.calc === 'fixed') ?? [];
  const body = () => ({ structureId, monthlyBasic: toPaise(basic || '0'), overrides: Object.fromEntries(Object.entries(overrides).filter(([k, v]) => v.trim() !== '' && fixed.some((c) => c.code === k)).map(([k, v]) => [k, toPaise(v)])) });
  const save = useAction(() => ({ path: `/payroll/staff/${row.staffId}`, method: 'PUT', body: body() }), { invalidate: ['payroll-staff'], success: t('common.saved'), onSuccess: onClose });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={row.name} closeLabel={t('common.close')}
      footer={<Button onClick={() => save.mutate()} loading={save.isPending} disabled={!(toPaise(basic || '0') > 0)}>{t('common.save')}</Button>}>
      <div className="grid gap-3">
        <Field label={t('payroll.structure')}><Select value={structureId} onChange={(e) => setStructureId(e.target.value)}>{structures.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Field>
        <Field label={t('payroll.monthlyBasic')}><Input inputMode="decimal" value={basic} onChange={(e) => setBasic(e.target.value)} /></Field>
        {fixed.length ? <p className="text-sm font-medium">{t('payroll.personal')}</p> : null}
        <div className="grid grid-cols-2 gap-3">
          {fixed.map((c) => <Field key={c.code} label={c.name} hint={t('payroll.defaultIs', { amount: inr(c.value) })}><Input inputMode="decimal" value={overrides[c.code] ?? ''} placeholder={rupees(c.value)} onChange={(e) => setOverrides({ ...overrides, [c.code]: e.target.value })} /></Field>)}
        </div>
      </div>
    </Dialog>
  );
}

function AdjustDialog({ staff, onClose }: { staff: StaffRow[]; onClose: () => void }) {
  const t = useTranslations();
  const [f, setF] = useState({ staffId: staff[0]?.staffId ?? '', month: todayIso().slice(0, 7), amount: '', recovery: false, reason: '' });
  const save = useAction(() => ({ path: '/payroll/adjustments', method: 'POST', body: { staffId: f.staffId, month: f.month, amount: toPaise(f.amount) * (f.recovery ? -1 : 1), reason: f.reason } }), { invalidate: ['payroll-runs'], success: t('payroll.adjustmentSaved'), onSuccess: onClose });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={t('payroll.adjustment')} description={t('payroll.adjustmentHelp')} closeLabel={t('common.close')}
      footer={<Button onClick={() => save.mutate()} loading={save.isPending} disabled={!f.staffId || !(toPaise(f.amount || '0') > 0) || f.reason.trim().length < 3}>{t('common.save')}</Button>}>
      <div className="grid gap-3">
        <Field label={t('payroll.staff')}><Select value={f.staffId} onChange={(e) => setF({ ...f, staffId: e.target.value })}>{staff.map((s) => <option key={s.staffId} value={s.staffId}>{s.name}</option>)}</Select></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('payroll.applyIn')}><Input type="month" value={f.month} onChange={(e) => setF({ ...f, month: e.target.value })} /></Field>
          <Field label={t('payroll.amount')}><Input inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></Field>
        </div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.recovery} onChange={(e) => setF({ ...f, recovery: e.target.checked })} className="size-4" />{t('payroll.isRecovery')}</label>
        <Field label={t('payroll.reason')}><Input value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} maxLength={200} /></Field>
      </div>
    </Dialog>
  );
}

// ───────────── structures ─────────────

function StructuresTab() {
  const t = useTranslations();
  const q = useScopedQuery<Structures>(['payroll-structures'], '/payroll/structures');
  const [editing, setEditing] = useState<Structures['structures'][number] | 'new' | null>(null);
  const describe = (c: Component) => {
    const base = c.calc === 'fixed' ? inr(c.value) : c.calc === 'percent_basic' ? t('payroll.pctBasic', { pct: c.value / 100 }) : t('payroll.pctGross', { pct: c.value / 100 });
    return [base, c.cap ? t('payroll.capAt', { amount: inr(c.cap) }) : null, c.maxGross ? t('payroll.uptoGross', { amount: inr(c.maxGross) }) : null].filter(Boolean).join(' · ');
  };
  return (
    <div className="grid gap-3">
      <div className="flex justify-end"><Button onClick={() => setEditing('new')}><Plus />{t('payroll.newStructure')}</Button></div>
      <QueryState isLoading={q.isLoading} error={q.error} skeleton={<Skeleton className="h-40" />}>
        {q.data?.structures.length === 0 ? <EmptyState title={t('payroll.noStructures')} body={t('payroll.noStructuresHelp')} /> : null}
        <div className="grid gap-3 lg:grid-cols-2">
          {q.data?.structures.map((s) => (
            <Card key={s.id}>
              <CardHeader title={s.name} description={t('payroll.staffCount', { count: s.staff })} action={<Button size="sm" variant="ghost" onClick={() => setEditing(s)} aria-label={t('common.edit')}><Pencil /></Button>} />
              <CardBody>
                <ul className="grid gap-1 text-sm">
                  {s.components.map((c) => (
                    <li key={c.code} className="flex justify-between gap-2">
                      <span>{c.name}</span>
                      <span className={c.kind === 'deduction' ? 'text-danger' : 'text-success'}>{describe(c)}</span>
                    </li>
                  ))}
                </ul>
              </CardBody>
            </Card>
          ))}
        </div>
      </QueryState>
      {editing && q.data ? <StructureDialog structure={editing === 'new' ? null : editing} defaults={q.data.defaults} onClose={() => setEditing(null)} /> : null}
    </div>
  );
}

interface Row { code: string; name: string; kind: 'earning' | 'deduction'; calc: Calc; value: string; cap: string; maxGross: string }
const toRow = (c: Component): Row => ({ code: c.code, name: c.name, kind: c.kind, calc: c.calc, value: c.calc === 'fixed' ? rupees(c.value) : String(c.value / 100), cap: c.cap ? rupees(c.cap) : '', maxGross: c.maxGross ? rupees(c.maxGross) : '' });
const fromRow = (r: Row): Component => ({ code: r.code.trim().toUpperCase(), name: r.name.trim(), kind: r.kind, calc: r.calc, value: r.calc === 'fixed' ? toPaise(r.value || '0') : Math.round(Number(r.value || 0) * 100), cap: r.cap ? toPaise(r.cap) : null, maxGross: r.maxGross ? toPaise(r.maxGross) : null });

function StructureDialog({ structure, defaults, onClose }: { structure: Structures['structures'][number] | null; defaults: Component[]; onClose: () => void }) {
  const t = useTranslations();
  const [name, setName] = useState(structure?.name ?? '');
  const [rows, setRows] = useState<Row[]>((structure?.components ?? defaults).map(toRow));
  const set = (i: number, patch: Partial<Row>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const body = () => ({ name, components: rows.map(fromRow) });
  const save = useAction(() => (structure ? { path: `/payroll/structures/${structure.id}`, method: 'PUT', body: body() } : { path: '/payroll/structures', method: 'POST', body: body() }), { invalidate: ['payroll-structures'], success: t('common.saved'), onSuccess: onClose });
  const valid = name.trim().length >= 2 && rows.every((r) => /^[A-Za-z][A-Za-z0-9_]{1,11}$/.test(r.code.trim()) && r.name.trim().length >= 2);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={structure ? t('payroll.editStructure') : t('payroll.newStructure')} description={t('payroll.structureHelp')} closeLabel={t('common.close')} className="max-w-3xl"
      footer={<Button onClick={() => save.mutate()} loading={save.isPending} disabled={!valid}>{t('common.save')}</Button>}>
      <div className="grid gap-3">
        <Field label={t('payroll.structureName')}><Input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} /></Field>
        <ul className="grid gap-3">
          {rows.map((r, i) => (
            <li key={i} className="grid gap-2 rounded-md border border-border p-3 sm:grid-cols-[6rem_1fr_8rem_9rem_auto]">
              <Field label={t('payroll.code')}><Input value={r.code} onChange={(e) => set(i, { code: e.target.value.toUpperCase() })} maxLength={12} /></Field>
              <Field label={t('payroll.componentName')}><Input value={r.name} onChange={(e) => set(i, { name: e.target.value })} maxLength={60} /></Field>
              <Field label={t('payroll.kind')}><Select value={r.kind} onChange={(e) => set(i, { kind: e.target.value as Row['kind'] })}>{(['earning', 'deduction'] as const).map((k) => <option key={k} value={k}>{t(`payroll.kinds.${k}`)}</option>)}</Select></Field>
              <Field label={t('payroll.calc')}><Select value={r.calc} onChange={(e) => set(i, { calc: e.target.value as Calc })}>{(['fixed', 'percent_basic', 'percent_gross'] as const).map((k) => <option key={k} value={k}>{t(`payroll.calcs.${k}`)}</option>)}</Select></Field>
              <div className="flex items-end"><Button size="sm" variant="ghost" onClick={() => setRows(rows.filter((_, j) => j !== i))} aria-label={t('common.delete')}><X /></Button></div>
              <div className="grid grid-cols-3 gap-2 sm:col-span-5">
                <Field label={r.calc === 'fixed' ? t('payroll.amount') : t('payroll.percent')}><Input inputMode="decimal" value={r.value} onChange={(e) => set(i, { value: e.target.value })} /></Field>
                <Field label={t('payroll.cap')}><Input inputMode="decimal" value={r.cap} onChange={(e) => set(i, { cap: e.target.value })} /></Field>
                <Field label={t('payroll.maxGross')}><Input inputMode="decimal" value={r.maxGross} onChange={(e) => set(i, { maxGross: e.target.value })} /></Field>
              </div>
            </li>
          ))}
        </ul>
        <div><Button size="sm" variant="secondary" disabled={rows.length >= 30} onClick={() => setRows([...rows, { code: '', name: '', kind: 'earning', calc: 'fixed', value: '0', cap: '', maxGross: '' }])}><Plus />{t('payroll.addComponent')}</Button></div>
      </div>
    </Dialog>
  );
}
