'use client';

import { Badge, Button, Card, DataList, Dialog, Field, Input, Select, toast } from '@smartschool/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { api } from '@/lib/api';
import { inr } from '@/lib/fees';
import { useErrorMessage } from './query-state';

export interface PartnerRow { id: string; name: string; kind: 'reseller' | 'school'; email: string | null; mobile: string | null; commissionBp: number; active: boolean; codes: Array<{ code: string; percentOff: number; active: boolean }>; schools: number; due: number; paid: number }
interface Statement { partner: { name: string }; rows: Array<{ id: string; school: string; invoice: string; paidOn: string | null; base: number; amount: number; status: string; payoutRef: string | null }> }

export const usePartners = () => useQuery({ queryKey: ['platform-partners'], queryFn: () => api<PartnerRow[]>('/platform/billing/partners') });

/** FR-BIL-09 partners: codes, schools brought in, commission due and payouts. */
export function PartnersCard() {
  const t = useTranslations();
  const qc = useQueryClient();
  const errorMessage = useErrorMessage();
  const q = usePartners();
  const [form, setForm] = useState({ name: '', kind: 'reseller', commission: '10' });
  const [statement, setStatement] = useState<string | null>(null);
  const create = async () => {
    try {
      await api('/platform/billing/partners', { method: 'POST', body: { name: form.name, kind: form.kind, commissionBp: Math.round(Number(form.commission) * 100) } });
      setForm({ name: '', kind: 'reseller', commission: '10' });
      toast.success(t('common.saved'));
      await qc.invalidateQueries({ queryKey: ['platform-partners'] });
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  return (
    <Card className="mt-6 p-4">
      <h2 className="mb-1 font-semibold">{t('partners.title')}</h2>
      <p className="mb-3 text-sm text-muted">{t('partners.help')}</p>
      <DataList
        rows={q.data ?? []}
        rowKey={(p) => p.id}
        columns={[
          { key: 'name', header: t('partners.name'), cell: (p) => <span>{p.name}{p.kind === 'school' ? <Badge className="ml-2">{t('partners.kinds.school')}</Badge> : null}</span> },
          { key: 'codes', header: t('partners.codes'), cell: (p) => p.codes.map((c) => c.code).join(', ') || '–' },
          { key: 'rate', header: t('partners.rate'), align: 'right', cell: (p) => `${p.commissionBp / 100}%` },
          { key: 'schools', header: t('partners.schools'), align: 'right', cell: (p) => p.schools },
          { key: 'due', header: t('partners.due'), align: 'right', cell: (p) => inr(p.due) },
          { key: 'paid', header: t('partners.paid'), align: 'right', cell: (p) => inr(p.paid) },
          { key: 'open', header: '', align: 'right', cell: (p) => <Button size="sm" variant="ghost" onClick={() => setStatement(p.id)}>{t('partners.statement')}</Button> },
        ]}
      />
      <div className="mt-3 flex flex-wrap items-end gap-2">
        <Field label={t('partners.name')}><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
        <Field label={t('partners.kind')}><Select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}>{(['reseller', 'school'] as const).map((k) => <option key={k} value={k}>{t(`partners.kinds.${k}`)}</option>)}</Select></Field>
        <Field label={t('partners.rate')}><Input className="w-24" inputMode="decimal" value={form.commission} onChange={(e) => setForm({ ...form, commission: e.target.value })} /></Field>
        <Button disabled={form.name.trim().length < 2} onClick={() => void create()}>{t('partners.add')}</Button>
      </div>
      {statement ? <StatementDialog id={statement} onClose={() => setStatement(null)} /> : null}
    </Card>
  );
}

function StatementDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const t = useTranslations();
  const qc = useQueryClient();
  const errorMessage = useErrorMessage();
  const q = useQuery({ queryKey: ['platform-partner', id], queryFn: () => api<Statement>(`/platform/billing/partners/${id}/statement`) });
  const [ref, setRef] = useState('');
  const due = (q.data?.rows ?? []).filter((r) => r.status === 'due').reduce((s, r) => s + r.amount, 0);
  const pay = async () => {
    try {
      await api(`/platform/billing/partners/${id}/payout`, { method: 'POST', body: { reference: ref } });
      toast.success(t('common.saved'));
      await qc.invalidateQueries({ queryKey: ['platform-partners'] });
      await qc.invalidateQueries({ queryKey: ['platform-partner', id] });
      setRef('');
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={q.data?.partner.name ?? ''} description={t('partners.dueTotal', { amount: inr(due) })} closeLabel={t('common.close')} className="max-w-2xl"
      footer={due > 0 ? <div className="flex items-end gap-2"><Field label={t('partners.payoutRef')}><Input value={ref} onChange={(e) => setRef(e.target.value)} /></Field><Button onClick={() => void pay()} disabled={ref.trim().length < 3}>{t('partners.markPaid')}</Button></div> : undefined}>
      <DataList
        rows={q.data?.rows ?? []}
        rowKey={(r) => r.id}
        columns={[
          { key: 'school', header: t('partners.school'), cell: (r) => r.school },
          { key: 'invoice', header: t('partners.invoice'), cell: (r) => <span className="font-mono text-xs">{r.invoice}</span> },
          { key: 'amount', header: t('partners.commission'), align: 'right', cell: (r) => inr(r.amount) },
          { key: 'status', header: t('platformPage.status'), cell: (r) => <Badge tone={r.status === 'paid' ? 'good' : 'warn'}>{r.status === 'paid' ? (r.payoutRef ?? t('partners.paid')) : t('partners.due')}</Badge> },
        ]}
      />
    </Dialog>
  );
}
