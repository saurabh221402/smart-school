'use client';

import { Badge, Button, Card, DataList, Dialog, EmptyState, Field, Input, PageHeader, Select, Skeleton, Spinner, toast } from '@smartschool/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Building, Plus } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { type FormEvent, useDeferredValue, useEffect, useState } from 'react';
import { BrandMark } from '@/components/brand';
import { QueryState, useErrorMessage } from '@/components/query-state';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';

interface OrgRow { id: string; name: string; planKey: string; planStatus: string; trialEndsOn: string | null; isDemo: boolean; branches: number; members: number; createdAt: string }

/** Platform admin console (FR-PLT-01, basic): search organizations and see their health. */
export default function PlatformPage() {
  const t = useTranslations();
  const router = useRouter();
  const { status, user } = useSession();
  const [search, setSearch] = useState('');
  const [creating, setCreating] = useState(false);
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
            ]}
          />
        </QueryState>
      </main>
    </div>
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
