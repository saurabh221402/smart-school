'use client';

import { buildPlan, computeFine, FEE_PRESETS, type FeePreset } from '@smartschool/contracts';
import { Badge, Button, Card, CardBody, CardHeader, DataList, Dialog, EmptyState, Field, Input, PageHeader, Select, toast } from '@smartschool/ui';
import { ArrowLeft, Plus, Sparkles, Users } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { QueryState } from '@/components/query-state';
import { inr, toPaise } from '@/lib/fees';
import { type ClassesResponse, ddmmyyyy } from '@/lib/people-types';
import { useAction, useScopedQuery } from '@/lib/query';
import { useShellContext } from '@/lib/use-context';

interface Head { id: string; code: string; name: string; kind: string }
interface Structure { id: string; name: string; className: string | null; plan: string; students: number; annualTotal: number; installments: Array<{ id: string; name: string; dueOn: string; total: number }> }
interface FineRule { type: 'per_day' | 'per_installment' | 'slab'; amount: number; graceDays: number; cap: number | null }

/** FR-FEE-00 fee setup: presets, live preview, then assign; FR-FEE-05 fine rule with simulator. */
export default function FeeSetupPage() {
  const t = useTranslations();
  const heads = useScopedQuery<Head[]>(['fee-heads'], '/fees/heads');
  const structures = useScopedQuery<Structure[]>(['fee-structures'], '/fees/structures');
  const [wizard, setWizard] = useState(false);
  const defaults = useAction(() => ({ path: '/fees/heads/defaults', method: 'POST' }), { invalidate: ['fee-heads'], success: t('academics.created') });
  const assign = useAction((id: string) => ({ path: `/fees/structures/${id}/assign`, method: 'POST', body: {} }), {
    invalidate: ['fee-structures'],
    onSuccess: (r) => toast.success(t('fees.assigned', { students: (r as { assigned: number }).assigned, invoices: (r as { invoices: number }).invoices })),
  });
  return (
    <>
      <Link href="/fees" className="mb-3 inline-flex items-center gap-1 text-sm text-muted hover:text-foreground"><ArrowLeft className="size-4" />{t('fees.counter')}</Link>
      <PageHeader title={t('fees.setup')} description={t('fees.setupHelp')} actions={<Button onClick={() => setWizard(true)} disabled={!heads.data?.length}><Plus />{t('fees.newStructure')}</Button>} />
      <div className="grid gap-5">
        <QueryState isLoading={heads.isLoading} error={heads.error}>
          {heads.data?.length === 0 ? (
            <EmptyState title={t('fees.noHeads')} action={<Button onClick={() => defaults.mutate()} loading={defaults.isPending}><Sparkles />{t('fees.addDefaultHeads')}</Button>} />
          ) : null}
        </QueryState>
        <Card>
          <CardHeader title={t('fees.structures')} />
          <CardBody>
            <QueryState isLoading={structures.isLoading} error={structures.error}>
              <DataList
                rows={structures.data ?? []}
                rowKey={(r) => r.id}
                empty={<EmptyState title={t('fees.noStructures')} />}
                columns={[
                  { key: 'c', header: t('students.classSection'), cell: (r) => <span className="font-medium">{r.className}</span> },
                  { key: 'n', header: t('fees.structureName'), cell: (r) => r.name },
                  { key: 'p', header: t('fees.installments'), cell: (r) => r.installments.map((i) => ddmmyyyy(i.dueOn)).join(', ') },
                  { key: 't', header: t('fees.annual'), align: 'right', cell: (r) => inr(r.annualTotal) },
                  { key: 's', header: t('nav.students'), align: 'right', cell: (r) => r.students },
                  { key: 'a', header: '', align: 'right', cell: (r) => <Button size="sm" variant="secondary" loading={assign.isPending && assign.variables === r.id} onClick={() => assign.mutate(r.id)}><Users />{t('fees.assign')}</Button> },
                ]}
              />
            </QueryState>
          </CardBody>
        </Card>
        <FineRuleCard />
      </div>
      {wizard && heads.data ? <StructureWizard heads={heads.data} onClose={() => setWizard(false)} /> : null}
    </>
  );
}

function StructureWizard({ heads, onClose }: { heads: Head[]; onClose: () => void }) {
  const t = useTranslations();
  const ctx = useShellContext();
  const classes = useScopedQuery<ClassesResponse>(['classes'], '/academics/classes');
  const [preset, setPreset] = useState<FeePreset>('quarterly');
  const [name, setName] = useState('');
  const [classIds, setClassIds] = useState<string[]>([]);
  const [dueDay, setDueDay] = useState(10);
  const [amounts, setAmounts] = useState<Record<string, { amount: string; once: boolean }>>(() =>
    Object.fromEntries(heads.map((h) => [h.id, { amount: '', once: h.kind === 'admission' || h.kind === 'annual' }])),
  );
  const yearStart = `${(ctx.data?.currentAcademicYear?.name ?? new Date().getFullYear().toString()).slice(0, 4)}-04-01`;
  const plan = useMemo(
    () => buildPlan({ preset, yearStartsOn: yearStart, dueDay, heads: heads.map((h) => ({ headId: h.id, amount: toPaise(amounts[h.id]?.amount || '0') || 0, frequency: (amounts[h.id]?.once ? 'once' : 'recurring') as 'once' | 'recurring' })).filter((h) => h.amount > 0) }),
    [preset, yearStart, dueDay, heads, amounts],
  );
  const annual = plan.reduce((s, i) => s + i.lines.reduce((t2, l) => t2 + l.amount, 0), 0);
  const save = useAction(() => ({ path: '/fees/structures', method: 'POST', body: { name: name || t(`fees.presets.${preset}`), classIds, plan: preset, installments: plan.map((i) => ({ name: i.name, dueOn: i.dueOn, lines: i.lines })) } }), {
    invalidate: ['fee-structures'],
    success: t('fees.structureSaved'),
    onSuccess: onClose,
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={t('fees.newStructure')} description={t('fees.wizardHelp')} closeLabel={t('common.close')} className="sm:max-w-3xl" footer={<Button onClick={() => save.mutate()} loading={save.isPending} disabled={!classIds.length || annual === 0}>{t('common.save')}</Button>}>
      <div className="grid gap-5">
        <div className="grid gap-2 sm:grid-cols-4">
          {(Object.keys(FEE_PRESETS) as FeePreset[]).map((p) => (
            <button key={p} type="button" onClick={() => setPreset(p)} className={`rounded-lg border p-3 text-left text-sm ${preset === p ? 'border-brand bg-brand-soft' : 'border-border'}`}>
              <span className="block font-medium">{t(`fees.presets.${p}`)}</span>
              <span className="text-xs text-muted">{t('fees.installmentsN', { n: FEE_PRESETS[p].months.length })}</span>
            </button>
          ))}
        </div>
        <div className="grid gap-3 sm:grid-cols-[1fr_8rem]">
          <Field label={t('fees.structureName')} optionalLabel={t('common.optional')}><Input value={name} onChange={(e) => setName(e.target.value)} placeholder={t(`fees.presets.${preset}`)} /></Field>
          <Field label={t('fees.dueDay')}><Input type="number" min={1} max={28} value={dueDay} onChange={(e) => setDueDay(Math.min(28, Math.max(1, Number(e.target.value) || 1)))} /></Field>
        </div>
        <fieldset>
          <legend className="mb-2 text-sm font-medium">{t('fees.forClasses')}</legend>
          <div className="flex flex-wrap gap-2">
            {(classes.data?.classes ?? []).map((c) => {
              const on = classIds.includes(c.id);
              return <button key={c.id} type="button" aria-pressed={on} onClick={() => setClassIds((x) => (on ? x.filter((y) => y !== c.id) : [...x, c.id]))} className={`rounded-full border px-3 py-1 text-sm ${on ? 'border-brand bg-brand-soft text-brand' : 'border-border text-muted'}`}>{c.name}</button>;
            })}
          </div>
        </fieldset>
        <fieldset className="grid gap-2">
          <legend className="mb-1 text-sm font-medium">{t('fees.yearlyAmounts')}</legend>
          {heads.filter((h) => h.kind !== 'fine').map((h) => (
            <div key={h.id} className="grid grid-cols-[1fr_9rem_auto] items-center gap-2">
              <span className="text-sm">{h.name}</span>
              <Input inputMode="decimal" aria-label={h.name} placeholder="0" value={amounts[h.id]?.amount ?? ''} onChange={(e) => setAmounts({ ...amounts, [h.id]: { ...amounts[h.id]!, amount: e.target.value } })} />
              <label className="flex items-center gap-1 text-xs text-muted"><input type="checkbox" className="accent-[var(--brand)]" checked={amounts[h.id]?.once ?? false} onChange={(e) => setAmounts({ ...amounts, [h.id]: { ...amounts[h.id]!, once: e.target.checked } })} />{t('fees.oneTime')}</label>
            </div>
          ))}
        </fieldset>
        <Card className="bg-surface-2">
          <CardHeader title={t('fees.preview')} description={t('fees.previewHelp', { total: inr(annual) })} />
          <CardBody>
            <ul className="grid gap-1 text-sm">
              {plan.map((i) => (
                <li key={i.order} className="flex justify-between gap-3">
                  <span>{`${i.name} · ${ddmmyyyy(i.dueOn)}`}</span>
                  <span className="font-medium tabular-nums">{inr(i.lines.reduce((s, l) => s + l.amount, 0))}</span>
                </li>
              ))}
            </ul>
          </CardBody>
        </Card>
      </div>
    </Dialog>
  );
}

function FineRuleCard() {
  const t = useTranslations();
  const q = useScopedQuery<FineRule | null>(['fine-rule'], '/fees/fine-rule');
  const [draft, setDraft] = useState<{ type: FineRule['type']; amount: string; graceDays: string; cap: string } | null>(null);
  const r = draft ?? { type: q.data?.type ?? 'per_day', amount: q.data ? String(q.data.amount / 100) : '10', graceDays: String(q.data?.graceDays ?? 5), cap: q.data?.cap ? String(q.data.cap / 100) : '' };
  const set = (patch: Partial<typeof r>) => setDraft({ ...r, ...patch });
  const save = useAction(() => ({ path: '/fees/fine-rule', method: 'PUT', body: { type: r.type, amount: toPaise(r.amount || '0'), graceDays: Number(r.graceDays) || 0, ...(r.cap ? { cap: toPaise(r.cap) } : {}) } }), { invalidate: ['fine-rule'], success: t('settingsPage.saved'), onSuccess: () => setDraft(null) });
  const sample = (days: number) => computeFine({ type: r.type, amount: toPaise(r.amount || '0') || 0, graceDays: Number(r.graceDays) || 0, cap: r.cap ? toPaise(r.cap) : null }, '2026-07-10', new Date(Date.UTC(2026, 6, 10 + days)).toISOString().slice(0, 10));
  return (
    <Card>
      <CardHeader title={t('fees.fineRule')} description={t('fees.fineHelp')} action={q.data ? <Badge tone="good">{t('fees.active')}</Badge> : <Badge>{t('fees.noFine')}</Badge>} />
      <CardBody className="grid gap-4">
        <QueryState isLoading={q.isLoading} error={q.error}>
          <div className="grid gap-3 sm:grid-cols-4">
            <Field label={t('school.type')}>
              <Select value={r.type} onChange={(e) => set({ type: e.target.value as FineRule['type'] })}>
                <option value="per_day">{t('fees.fineTypes.per_day')}</option>
                <option value="per_installment">{t('fees.fineTypes.per_installment')}</option>
              </Select>
            </Field>
            <Field label={t('fees.amount')}><Input inputMode="decimal" value={r.amount} onChange={(e) => set({ amount: e.target.value })} /></Field>
            <Field label={t('fees.graceDays')}><Input type="number" min={0} value={r.graceDays} onChange={(e) => set({ graceDays: e.target.value })} /></Field>
            <Field label={t('fees.cap')} optionalLabel={t('common.optional')}><Input inputMode="decimal" value={r.cap} onChange={(e) => set({ cap: e.target.value })} /></Field>
          </div>
          <div className="rounded-md bg-surface-2 p-3 text-sm">
            <p className="mb-1 font-medium">{t('fees.simulator')}</p>
            <p className="text-muted">{[5, 15, 30, 60].map((d) => t('fees.fineAfter', { days: d, amount: inr(sample(d)) })).join(' · ')}</p>
          </div>
          <div><Button onClick={() => save.mutate()} loading={save.isPending} disabled={!draft}>{t('common.save')}</Button></div>
        </QueryState>
      </CardBody>
    </Card>
  );
}
