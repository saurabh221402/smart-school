'use client';

import { Badge, Button, Card, DataList, Dialog, EmptyState, Field, Input, PageHeader, Select, Skeleton, Spinner, StatTile, toast } from '@smartschool/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Building, Plus } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { type FormEvent, useDeferredValue, useEffect, useState } from 'react';
import { BrandMark } from '@/components/brand';
import { PartnersCard, usePartners } from '@/components/platform-partners';
import { QueryState, useErrorMessage } from '@/components/query-state';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import type { AuthResponse } from '@smartschool/contracts';
import { inrCompact } from '@/lib/fees';

interface OrgRow { id: string; name: string; planKey: string; planStatus: string; trialEndsOn: string | null; isDemo: boolean; branches: number; members: number; createdAt: string }

/** Platform admin console (FR-PLT-01, basic): search organizations and see their health. */
export default function PlatformPage() {
  const t = useTranslations();
  const router = useRouter();
  const { status, user } = useSession();
  const [search, setSearch] = useState('');
  const [creating, setCreating] = useState(false);
  const [supportOrg, setSupportOrg] = useState<OrgRow | null>(null);
  const q = useDeferredValue(search);
  const orgs = useQuery({
    queryKey: ['platform-orgs', q],
    queryFn: () => api<OrgRow[]>(`/platform/organizations?q=${encodeURIComponent(q)}`),
    enabled: status === 'authenticated' && !!user?.isPlatformAdmin,
  });

  useEffect(() => {
    if (status === 'anonymous') router.replace('/login');
  }, [status, router]);

  if (status !== 'authenticated') return <div className="grid min-h-dvh place-items-center"><Spinner label={t('common.loading')} /></div>;
  if (!user?.isPlatformAdmin) return <main className="p-6"><EmptyState title={t('states.noPermissionTitle')} body={t('states.noPermissionBody')} /></main>;

  return (
    <div className="min-h-dvh">
      <header className="flex h-14 items-center gap-3 border-b border-border bg-surface px-4">
        <BrandMark />
        <Badge tone="warn">{t('nav.platform')}</Badge>
        <Button asChild variant="ghost" size="sm" className="ml-auto"><Link href="/home"><ArrowLeft />{t('common.back')}</Link></Button>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-6">
        <PageHeader title={t('platformPage.title')} description={t('platformPage.description')} actions={<Button onClick={() => setCreating(true)}><Plus />{t('platformPage.newSchool')}</Button>} />
        {creating ? <NewSchool onClose={() => setCreating(false)} /> : null}
        <Revenue />
        {supportOrg ? <Support org={supportOrg} onClose={() => setSupportOrg(null)} /> : null}
        <Card className="mb-4 p-3">
          <Input type="search" placeholder={t('platformPage.search')} value={search} onChange={(e) => setSearch(e.target.value)} aria-label={t('common.search')} />
        </Card>
        <QueryState isLoading={orgs.isLoading} error={orgs.error} skeleton={<Skeleton className="h-64" />}>
          <DataList
            rows={orgs.data ?? []}
            rowKey={(o) => o.id}
            empty={<EmptyState icon={<Building />} title={t('states.emptyTitle')} />}
            columns={[
              { key: 'name', header: t('platformPage.organization'), cell: (o) => <span className="font-medium">{o.name}{o.isDemo ? <Badge className="ml-2">{t('platformPage.demo')}</Badge> : null}</span> },
              { key: 'plan', header: t('platformPage.plan'), cell: (o) => <span className="capitalize">{o.planKey}</span> },
              { key: 'status', header: t('platformPage.status'), cell: (o) => <Badge tone={o.planStatus === 'active' ? 'good' : o.planStatus === 'trial' ? 'brand' : 'warn'}>{o.planStatus}</Badge> },
              { key: 'branches', header: t('nav.branches'), align: 'right', cell: (o) => o.branches },
              { key: 'members', header: t('platformPage.members'), align: 'right', cell: (o) => o.members },
              { key: 'support', header: '', align: 'right', cell: (o) => <Button size="sm" variant="ghost" onClick={() => setSupportOrg(o)}>{t('platformPage.support')}</Button> },
            ]}
          />
        </QueryState>
        <Pricing />
        <PartnersCard />
      </main>
    </div>
  );
}

interface RevenueData { arr: number; mrr: number; active: number; trials: number; pastDue: number; churned: number; conversionPct: number | null; new30: number; expansion30: number; creditsSold30: number; onlineShare30: number | null; paymentVolume30: number }

/** FR-BIL-08 revenue dashboard. */
function Revenue() {
  const t = useTranslations();
  const q = useQuery({ queryKey: ['platform-revenue'], queryFn: () => api<RevenueData>('/platform/billing/revenue') });
  const r = q.data;
  if (!r) return null;
  return (
    <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
      <StatTile label={t('platformPage.mrr')} value={inrCompact(r.mrr)} sub={t('platformPage.arr', { arr: inrCompact(r.arr) })} />
      <StatTile label={t('platformPage.paying')} value={String(r.active)} sub={t('platformPage.trialsLine', { trials: r.trials, pastDue: r.pastDue })} />
      <StatTile label={t('platformPage.conversion')} value={r.conversionPct === null ? '–' : `${r.conversionPct}%`} sub={t('platformPage.newLine', { n: r.new30, churned: r.churned })} />
      <StatTile label={t('platformPage.volume')} value={inrCompact(r.paymentVolume30)} sub={t('platformPage.volumeLine', { share: r.onlineShare30 ?? 0, credits: r.creditsSold30.toLocaleString('en-IN') })} />
    </div>
  );
}

interface Catalogue { plans: Array<{ key: string; name: string; pricePerStudent: number; minStudents: number; maxStudents: number | null; includedCredits: number; entitlements: string[]; active: boolean }>; coupons: Array<{ code: string; percentOff: number; validUntil: string | null; maxUses: number | null; uses: number; active: boolean }> }

/** FR-BIL-01 prices are data: change them here without a deploy (new subscriptions only). */
function Pricing() {
  const t = useTranslations();
  const qc = useQueryClient();
  const errorMessage = useErrorMessage();
  const q = useQuery({ queryKey: ['platform-catalogue'], queryFn: () => api<Catalogue>('/platform/billing/catalogue') });
  const [prices, setPrices] = useState<Record<string, string>>({});
  const [coupon, setCoupon] = useState({ code: '', percentOff: '20', maxUses: '', partnerId: '' });
  const partners = usePartners();
  const run = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      toast.success(t('common.saved'));
      await qc.invalidateQueries({ queryKey: ['platform-catalogue'] });
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  if (!q.data) return null;
  return (
    <Card className="mt-6 p-4">
      <h2 className="mb-3 font-semibold">{t('platformPage.pricing')}</h2>
      <div className="grid gap-2">
        {q.data.plans.map((p) => (
          <div key={p.key} className="flex flex-wrap items-center gap-2 text-sm">
            <span className="w-40 font-medium">{p.name}</span>
            <Input aria-label={t('platformPage.pricePerStudent')} className="w-32" inputMode="decimal" value={prices[p.key] ?? String(p.pricePerStudent / 100)} onChange={(e) => setPrices({ ...prices, [p.key]: e.target.value })} />
            <span className="text-muted">{t('platformPage.perStudent')}</span>
            <Button size="sm" variant="secondary" disabled={prices[p.key] === undefined} onClick={() => void run(() => api(`/platform/billing/plans/${p.key}`, { method: 'PUT', body: { name: p.name, pricePerStudent: Math.round(Number(prices[p.key]) * 100), minStudents: p.minStudents, maxStudents: p.maxStudents, includedCredits: p.includedCredits, entitlements: p.entitlements, active: p.active } }))}>{t('common.save')}</Button>
          </div>
        ))}
      </div>
      <h3 className="mb-2 mt-5 text-sm font-semibold">{t('platformPage.coupons')}</h3>
      <ul className="mb-3 flex flex-wrap gap-2 text-xs">{q.data.coupons.map((c) => <li key={c.code}><Badge tone={c.active ? 'brand' : undefined}>{`${c.code} · ${c.percentOff}% · ${c.uses}${c.maxUses ? `/${c.maxUses}` : ''}`}</Badge></li>)}</ul>
      <div className="flex flex-wrap items-end gap-2">
        <Field label={t('billing.coupon')}><Input value={coupon.code} onChange={(e) => setCoupon({ ...coupon, code: e.target.value.toUpperCase() })} /></Field>
        <Field label={t('platformPage.percentOff')}><Input className="w-24" inputMode="numeric" value={coupon.percentOff} onChange={(e) => setCoupon({ ...coupon, percentOff: e.target.value })} /></Field>
        <Field label={t('platformPage.maxUses')} optionalLabel={t('common.optional')}><Input className="w-24" inputMode="numeric" value={coupon.maxUses} onChange={(e) => setCoupon({ ...coupon, maxUses: e.target.value })} /></Field>
        <Field label={t('partners.partner')} optionalLabel={t('common.optional')}><Select value={coupon.partnerId} onChange={(e) => setCoupon({ ...coupon, partnerId: e.target.value })}><option value="">{t('partners.none')}</option>{(partners.data ?? []).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select></Field>
        <Button disabled={coupon.code.length < 3} onClick={() => void run(() => api('/platform/billing/coupons', { method: 'PUT', body: { code: coupon.code, percentOff: Number(coupon.percentOff), maxUses: coupon.maxUses ? Number(coupon.maxUses) : null, partnerId: coupon.partnerId || null } }))}>{t('common.save')}</Button>
      </div>
    </Card>
  );
}

const BOARDS = ['CBSE', 'ICSE', 'STATE', 'IB', 'CAMBRIDGE', 'OTHER'] as const;

/** Onboard a pilot school: organization, first branch and an owner invited on WhatsApp. */
function NewSchool({ onClose }: { onClose: () => void }) {
  const t = useTranslations();
  const qc = useQueryClient();
  const errorMessage = useErrorMessage();
  const [f, setF] = useState({ name: '', branchName: '', code: '', board: 'CBSE', city: '', state: '', ownerName: '', mobile: '', students: '300', language: 'en' });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const save = useMutation({
    mutationFn: () =>
      api<{ id: string; invited: boolean }>('/platform/organizations', {
        method: 'POST',
        body: {
          name: f.name,
          estimatedStudents: Number(f.students) || 300,
          branch: { name: f.branchName || f.name, code: f.code, board: f.board, city: f.city || undefined, state: f.state || undefined },
          owner: { name: f.ownerName, mobile: f.mobile, language: f.language },
        },
      }),
    onSuccess: (r) => {
      toast.success(r.invited ? t('platformPage.createdInvited') : t('platformPage.created'));
      void qc.invalidateQueries({ queryKey: ['platform-orgs'] });
      onClose();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={t('platformPage.newSchool')} description={t('platformPage.newSchoolHint')} closeLabel={t('common.close')} footer={<Button form="new-school" type="submit" loading={save.isPending}>{t('common.save')}</Button>}>
      <form id="new-school" className="grid gap-3" onSubmit={(e: FormEvent) => { e.preventDefault(); save.mutate(); }}>
        <Field label={t('platformPage.schoolName')}><Input value={f.name} onChange={set('name')} required minLength={3} /></Field>
        <div className="grid grid-cols-[1fr_7rem] gap-3">
          <Field label={t('platformPage.branchName')} optionalLabel={t('common.optional')}><Input value={f.branchName} onChange={set('branchName')} /></Field>
          <Field label={t('platformPage.branchCode')}><Input value={f.code} onChange={set('code')} required pattern="[A-Za-z0-9]{2,10}" /></Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('platformPage.board')}>
            <Select value={f.board} onChange={set('board')}>{BOARDS.map((b) => <option key={b} value={b}>{b}</option>)}</Select>
          </Field>
          <Field label={t('platformPage.students')}><Input type="number" min={1} value={f.students} onChange={set('students')} /></Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('platformPage.city')} optionalLabel={t('common.optional')}><Input value={f.city} onChange={set('city')} /></Field>
          <Field label={t('platformPage.state')} optionalLabel={t('common.optional')}><Input value={f.state} onChange={set('state')} /></Field>
        </div>
        <Field label={t('platformPage.ownerName')}><Input value={f.ownerName} onChange={set('ownerName')} required minLength={2} /></Field>
        <div className="grid grid-cols-[1fr_7rem] gap-3">
          <Field label={t('platformPage.ownerMobile')}><Input type="tel" inputMode="tel" value={f.mobile} onChange={set('mobile')} required /></Field>
          <Field label={t('platformPage.language')}>
            <Select value={f.language} onChange={set('language')}><option value="en">{t('settingsPage.options.en')}</option><option value="hi">{t('settingsPage.options.hi')}</option></Select>
          </Field>
        </div>
      </form>
    </Dialog>
  );
}

/** FR-PLT-01: see an organization's staff and impersonate one with a recorded reason (time-limited). */
function Support({ org, onClose }: { org: OrgRow; onClose: () => void }) {
  const t = useTranslations();
  const router = useRouter();
  const errorMessage = useErrorMessage();
  const { signedIn } = useSession();
  const q = useQuery({ queryKey: ['platform-members', org.id], queryFn: () => api<Array<{ userId: string; name: string; role: string; mobile: string | null }>>(`/platform/organizations/${org.id}/members`) });
  const [reason, setReason] = useState('');
  const go = async (userId: string) => {
    try {
      const res = await api<AuthResponse>('/platform/impersonate', { method: 'POST', body: { userId, reason } });
      signedIn(res);
      router.push('/home');
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={org.name} description={t('platformPage.supportHint')} closeLabel={t('common.close')}>
      <div className="grid gap-3">
        <Field label={t('platformPage.reason')}><Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t('platformPage.reasonPlaceholder')} /></Field>
        <ul className="divide-y divide-border text-sm">
          {q.data?.map((m) => (
            <li key={m.userId} className="flex items-center gap-2 py-2">
              <span className="flex-1">{m.name}<span className="block text-xs text-muted">{[m.role, m.mobile].filter(Boolean).join(' · ')}</span></span>
              <Button size="sm" variant="secondary" disabled={reason.trim().length < 10} onClick={() => void go(m.userId)}>{t('platformPage.impersonate')}</Button>
            </li>
          ))}
        </ul>
      </div>
    </Dialog>
  );
}
