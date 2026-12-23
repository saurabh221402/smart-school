'use client';

import { Badge, Button, Card, CardBody, CardHeader, Dialog, EmptyState, Field, Input, PageHeader, Select, Skeleton, toast } from '@smartschool/ui';
import { Check, Download, MessageSquare, Puzzle, Receipt } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { QueryState, useErrorMessage } from '@/components/query-state';
import { api } from '@/lib/api';
import { inr } from '@/lib/fees';
import { ddmmyyyy } from '@/lib/people-types';
import { useAction, useScopedQuery } from '@/lib/query';
import { useSession } from '@/lib/session';

interface Overview {
  organization: { name: string; legalName: string | null; gstin: string | null; state: string | null };
  plan: string; status: string;
  stage: { kind: 'active' } | { kind: 'trial'; daysLeft: number } | { kind: 'read_only'; daysLeft: number } | { kind: 'cancelled' };
  subscription: { planKey: string; periodStart: string | null; periodEnd: string | null; billedStudents: number; graceUntil: string | null } | null;
  branches: Array<{ id: string; name: string; students: number }>;
  plans: Array<{ key: string; name: string; pricePerStudent: number; minStudents: number; maxStudents: number | null; includedCredits: number; entitlements: string[] }>;
  addons: Array<{ key: string; name: string; kind: string; pricing: string; price: number; setupFee: number; credits: number | null }>;
  invoices: Array<{ id: string; number: string; kind: string; status: string; total: number; issuedAt: string; dueOn: string; paidAt: string | null; hasPdf: boolean }>;
}
interface QuoteRes { lines: Array<{ description: string; amount: number }>; subtotal: number; discount: number; cgst: number; sgst: number; igst: number; total: number; periodStart: string | null; periodEnd: string | null }

async function goPay(res: { invoiceId: string; checkoutUrl: string }) {
  sessionStorage.setItem('ss.lastInvoice', res.invoiceId);
  sessionStorage.setItem('ss.payReturn', '/billing/return');
  window.location.assign(res.checkoutUrl);
}

/** FR-BIL-02..07 the school's own subscription: plan, trial, invoices, credit packs and add-ons. */
export default function BillingPage() {
  const t = useTranslations();
  const errorMessage = useErrorMessage();
  const q = useScopedQuery<Overview>(['billing'], '/billing');
  const [choosing, setChoosing] = useState<string | null>(null);
  const [buying, setBuying] = useState<Overview['addons'][number] | null>(null);
  const b = q.data;
  const download = async (id: string) => {
    try {
      const r = await api<{ url: string }>(`/billing/invoices/${id}/url`);
      window.open(r.url, '_blank', 'noopener');
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  const payInvoice = async (id: string) => {
    try {
      await goPay(await api<{ invoiceId: string; checkoutUrl: string }>(`/billing/invoices/${id}/pay`, { method: 'POST', idempotencyKey: crypto.randomUUID() }));
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  const students = b?.branches.reduce((s, x) => s + x.students, 0) ?? 0;
  return (
    <>
      <PageHeader title={t('billing.title')} description={t('billing.description')} />
      <QueryState isLoading={q.isLoading} error={q.error} skeleton={<Skeleton className="h-96" />}>
        {b ? (
          <div className="grid gap-4">
            <Card>
              <CardBody className="flex flex-wrap items-center gap-3 pt-4">
                <div className="min-w-0 flex-1">
                  <p className="text-sm text-muted">{t('billing.currentPlan')}</p>
                  <p className="text-xl font-semibold">{b.plans.find((p) => p.key === b.plan)?.name ?? b.plan}</p>
                  <p className="text-sm text-muted">
                    {b.stage.kind === 'trial' ? t('billing.trialLeft', { days: b.stage.daysLeft })
                      : b.stage.kind === 'read_only' ? t('billing.readOnlyLeft', { days: b.stage.daysLeft })
                      : b.subscription?.periodEnd ? t('billing.paidUntil', { date: ddmmyyyy(b.subscription.periodEnd) }) : null}
                  </p>
                </div>
                <Badge tone={b.status === 'active' ? 'good' : b.status === 'trial' ? 'brand' : 'bad'}>{t(`billing.status.${b.stage.kind === 'read_only' ? 'read_only' : (b.status as 'active')}`)}</Badge>
              </CardBody>
            </Card>

            <section>
              <h2 className="mb-2 font-semibold">{t('billing.plans')}</h2>
              <p className="mb-3 text-sm text-muted">{t('billing.plansHint', { students })}</p>
              <div className="grid gap-3 md:grid-cols-3">
                {b.plans.filter((p) => p.pricePerStudent > 0).map((p) => (
                  <Card key={p.key} className={p.key === b.plan ? 'border-brand' : ''}>
                    <CardBody className="grid gap-2 pt-4">
                      <p className="font-semibold">{p.name}</p>
                      <p><span className="text-2xl font-semibold">{inr(p.pricePerStudent)}</span><span className="text-sm text-muted">{t('billing.perStudentYear')}</span></p>
                      <p className="text-xs text-muted">{t('billing.planFacts', { min: p.minStudents, credits: p.includedCredits })}</p>
                      <ul className="grid gap-1 text-xs">{p.entitlements.filter((e) => !['core', 'academics', 'students', 'staff', 'dashboards'].includes(e)).slice(0, 8).map((e) => <li key={e} className="flex items-center gap-1"><Check className="size-3 text-success" />{t(`modules.${e as 'fees'}`)}</li>)}</ul>
                      <Button className="mt-2" variant={p.key === b.plan ? 'primary' : 'secondary'} onClick={() => setChoosing(p.key)}>{p.key === b.plan && b.status === 'active' ? t('billing.renew') : t('billing.choose')}</Button>
                    </CardBody>
                  </Card>
                ))}
              </div>
            </section>

            <div className="grid gap-4 lg:grid-cols-2">
              <Card>
                <CardHeader title={t('billing.credits')} description={t('billing.creditsHint')} />
                <CardBody className="grid gap-2">
                  {b.addons.filter((a) => a.kind === 'credit_pack').map((a) => (
                    <div key={a.key} className="flex items-center gap-3 rounded-md border border-border p-3">
                      <MessageSquare className="size-4 text-muted" />
                      <span className="flex-1 text-sm">{a.name}</span>
                      <span className="text-sm font-medium">{inr(a.price)}</span>
                      <Button size="sm" variant="secondary" onClick={() => setBuying(a)}>{t('billing.buy')}</Button>
                    </div>
                  ))}
                </CardBody>
              </Card>
              <Card>
                <CardHeader title={t('billing.addons')} />
                <CardBody className="grid gap-2">
                  {b.addons.filter((a) => a.kind === 'module').map((a) => (
                    <div key={a.key} className="flex items-center gap-3 rounded-md border border-border p-3">
                      <Puzzle className="size-4 text-muted" />
                      <span className="flex-1 text-sm">{a.name}<span className="block text-xs text-muted">{`${inr(a.price)} ${t(`billing.pricing.${a.pricing as 'flat'}`)}`}</span></span>
                      <Button size="sm" variant="secondary" onClick={() => setBuying(a)}>{t('billing.buy')}</Button>
                    </div>
                  ))}
                </CardBody>
              </Card>
            </div>

            <Card>
              <CardHeader title={t('billing.invoices')} />
              <CardBody>
                {b.invoices.length === 0 ? <EmptyState icon={<Receipt />} title={t('billing.noInvoices')} /> : (
                  <ul className="divide-y divide-border text-sm">
                    {b.invoices.map((i) => (
                      <li key={i.id} className="flex flex-wrap items-center gap-3 py-2">
                        <span className="font-mono">{i.number}</span>
                        <span className="text-muted">{t(`billing.kinds.${i.kind as 'subscription'}`)}</span>
                        <span className="ml-auto font-medium">{inr(i.total)}</span>
                        <Badge tone={i.status === 'paid' ? 'good' : i.status === 'void' ? undefined : 'warn'}>{t(`billing.invoiceStatus.${i.status as 'paid'}`)}</Badge>
                        {i.status === 'issued' ? <Button size="sm" onClick={() => void payInvoice(i.id)}>{t('billing.payNow')}</Button> : null}
                        {i.hasPdf ? <Button size="sm" variant="ghost" onClick={() => void download(i.id)} aria-label={t('billing.download')}><Download /></Button> : null}
                      </li>
                    ))}
                  </ul>
                )}
              </CardBody>
            </Card>

            <Profile key={`${b.organization.legalName}-${b.organization.gstin}`} org={b.organization} />
          </div>
        ) : null}
      </QueryState>
      {choosing ? <Checkout body={{ kind: 'subscription', planKey: choosing }} onClose={() => setChoosing(null)} /> : null}
      {buying && b ? <Checkout body={{ kind: buying.kind === 'credit_pack' ? 'credits' : 'addon', addonKey: buying.key }} branches={b.branches} onClose={() => setBuying(null)} /> : null}
    </>
  );
}

function Checkout({ body, branches, onClose }: { body: { kind: string; planKey?: string; addonKey?: string }; branches?: Array<{ id: string; name: string }>; onClose: () => void }) {
  const t = useTranslations();
  const errorMessage = useErrorMessage();
  const [coupon, setCoupon] = useState('');
  const [applied, setApplied] = useState('');
  const [branchId, setBranchId] = useState(branches?.[0]?.id ?? '');
  const full = { ...body, ...(applied ? { coupon: applied } : {}), ...(branches ? { branchId } : {}) };
  const { membershipId } = useSession();
  const quote = useQuery({ queryKey: ['billing-quote', JSON.stringify(full), membershipId], queryFn: () => api<QuoteRes>('/billing/quote', { method: 'POST', body: full }), retry: false });
  const [key] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const data = quote.data;
  const pay = async () => {
    setBusy(true);
    try {
      await goPay(await api<{ invoiceId: string; checkoutUrl: string }>('/billing/checkout', { method: 'POST', body: full, idempotencyKey: key }));
    } catch (e) {
      toast.error(errorMessage(e));
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={t('billing.checkout')} closeLabel={t('common.close')}
      footer={<Button onClick={() => void pay()} loading={busy} disabled={!data}>{data ? t('billing.payAmount', { amount: inr(data.total) }) : t('common.loading')}</Button>}>
      <div className="grid gap-3 text-sm">
        {branches && branches.length > 1 ? <Field label={t('timetable.section')}><Select value={branchId} onChange={(e) => setBranchId(e.target.value)}>{branches.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select></Field> : null}
        {data ? (
          <>
            <ul className="grid gap-1">{data.lines.map((l) => <li key={l.description} className="flex justify-between gap-3"><span>{l.description}</span><span className="tabular-nums">{inr(l.amount)}</span></li>)}</ul>
            {data.discount ? <p className="flex justify-between text-success"><span>{t('billing.discount')}</span><span>{`− ${inr(data.discount)}`}</span></p> : null}
            <p className="flex justify-between text-muted"><span>{t('billing.gst')}</span><span>{inr(data.cgst + data.sgst + data.igst)}</span></p>
            <p className="flex justify-between border-t border-border pt-2 font-semibold"><span>{t('billing.total')}</span><span>{inr(data.total)}</span></p>
            {data.periodStart && data.periodEnd ? <p className="text-xs text-muted">{t('billing.period', { from: ddmmyyyy(data.periodStart), to: ddmmyyyy(data.periodEnd) })}</p> : null}
          </>
        ) : quote.isError ? <p className="text-danger">{errorMessage(quote.error)}</p> : <Skeleton className="h-24" />}
        {body.kind === 'subscription' ? (
          <div className="flex items-end gap-2">
            <Field label={t('billing.coupon')} optionalLabel={t('common.optional')} className="flex-1"><Input value={coupon} onChange={(e) => setCoupon(e.target.value.toUpperCase())} /></Field>
            <Button variant="secondary" onClick={() => setApplied(coupon.trim())} disabled={!coupon.trim()}>{t('billing.apply')}</Button>
          </div>
        ) : null}
      </div>
    </Dialog>
  );
}

function Profile({ org }: { org: Overview['organization'] }) {
  const t = useTranslations();
  const [f, setF] = useState({ legalName: org.legalName ?? org.name, gstin: org.gstin ?? '', state: org.state ?? '' });
  const save = useAction(() => ({ path: '/billing/profile', method: 'PUT', body: { legalName: f.legalName, gstin: f.gstin.trim() || null, state: f.state } }), { invalidate: ['billing'], success: t('common.saved') });
  return (
    <Card>
      <CardHeader title={t('billing.profile')} description={t('billing.profileHint')} />
      <CardBody className="grid gap-3 sm:grid-cols-3">
        <Field label={t('billing.legalName')}><Input value={f.legalName} onChange={(e) => setF({ ...f, legalName: e.target.value })} /></Field>
        <Field label={t('billing.gstin')} optionalLabel={t('common.optional')}><Input value={f.gstin} onChange={(e) => setF({ ...f, gstin: e.target.value.toUpperCase() })} maxLength={15} /></Field>
        <Field label={t('platformPage.state')}><Input value={f.state} onChange={(e) => setF({ ...f, state: e.target.value })} /></Field>
        <div className="sm:col-span-3"><Button onClick={() => save.mutate()} loading={save.isPending}>{t('common.save')}</Button></div>
      </CardBody>
    </Card>
  );
}
