'use client';

import { Badge, Button, DataList, Dialog, EmptyState, Field, Input, PageHeader, Select, Skeleton } from '@smartschool/ui';
import { Plus, Upload, Users } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { type FormEvent, useDeferredValue, useState } from 'react';
import { QueryState } from '@/components/query-state';
import { useRoleLabel } from '@/lib/labels';
import { can } from '@/lib/nav';
import type { StaffRow } from '@/lib/people-types';
import { useAction, useScopedQuery } from '@/lib/query';
import { useShellContext } from '@/lib/use-context';

/** FR-STF-01 staff directory. */
export default function StaffPage() {
  const t = useTranslations();
  const router = useRouter();
  const roleLabel = useRoleLabel();
  const ctx = useShellContext();
  const [q, setQ] = useState('');
  const search = useDeferredValue(q.trim());
  const list = useScopedQuery<StaffRow[]>(['staff', search], `/staff${search ? `?q=${encodeURIComponent(search)}` : ''}`);
  const [open, setOpen] = useState(false);
  const canManage = can(ctx.data, 'staff.manage') && !!ctx.data?.branchId;

  return (
    <>
      <PageHeader
        title={t('nav.staff')}
        actions={canManage ? (
          <>
            <Button asChild variant="secondary"><Link href="/imports?kind=staff"><Upload />{t('students.import')}</Link></Button>
            <Button onClick={() => setOpen(true)}><Plus />{t('staff.add')}</Button>
          </>
        ) : null}
      />
      <Input className="mb-4" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('staff.searchPlaceholder')} aria-label={t('common.search')} />
      <QueryState isLoading={list.isLoading} error={list.error} retry={() => void list.refetch()} skeleton={<Skeleton className="h-96" />}>
        <DataList
          rows={list.data ?? []}
          rowKey={(s) => s.id}
          onRowClick={(s) => router.push(`/staff/${s.id}`)}
          empty={<EmptyState icon={<Users />} title={t('staff.empty')} />}
          columns={[
            { key: 'name', header: t('students.name'), cell: (s) => <span className="font-medium">{s.name}</span> },
            { key: 'code', header: t('staff.employeeCode'), cell: (s) => <span className="font-mono text-xs">{s.employeeCode}</span> },
            { key: 'role', header: t('staff.role'), cell: (s) => (s.role ? roleLabel(s.role) : '–') },
            { key: 'designation', header: t('staff.designation'), className: 'hidden lg:table-cell', cell: (s) => s.designation ?? '–' },
            { key: 'status', header: t('students.status'), cell: (s) => <Badge tone={s.activated ? 'good' : 'warn'}>{s.activated ? t('staff.active') : t('staff.invited')}</Badge> },
          ]}
        />
      </QueryState>
      <AddStaffDialog open={open} onOpenChange={setOpen} />
    </>
  );
}

function AddStaffDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const t = useTranslations();
  const roleLabel = useRoleLabel();
  const router = useRouter();
  const empty = { name: '', mobile: '', email: '', designation: '', role: 'teacher', type: 'teaching' };
  const [f, setF] = useState(empty);
  const create = useAction(() => ({ path: '/staff', method: 'POST', body: Object.fromEntries(Object.entries(f).filter(([, v]) => v !== '')) }), {
    invalidate: ['staff', 'teachers'],
    success: t('staff.invitedToast'),
    onSuccess: (r) => { onOpenChange(false); setF(empty); router.push(`/staff/${(r as { id: string }).id}`); },
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={t('staff.add')} description={t('staff.addHelp')} closeLabel={t('common.close')} footer={<><Button variant="secondary" onClick={() => onOpenChange(false)}>{t('common.cancel')}</Button><Button form="staff-form" type="submit" loading={create.isPending}>{t('staff.addAndInvite')}</Button></>}>
      <form id="staff-form" className="grid gap-3 sm:grid-cols-2" onSubmit={(e: FormEvent) => { e.preventDefault(); create.mutate(); }}>
        <Field label={t('students.name')} className="sm:col-span-2"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required minLength={2} /></Field>
        <Field label={t('auth.mobile')}><Input type="tel" inputMode="numeric" value={f.mobile} onChange={(e) => setF({ ...f, mobile: e.target.value })} required /></Field>
        <Field label={t('staff.email')} optionalLabel={t('common.optional')}><Input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
        <Field label={t('staff.role')}>
          <Select value={f.role} onChange={(e) => setF({ ...f, role: e.target.value, type: e.target.value === 'staff' ? 'non_teaching' : 'teaching' })}>
            {['teacher', 'staff', 'accountant', 'branch_admin'].map((r) => <option key={r} value={r}>{roleLabel(r)}</option>)}
          </Select>
        </Field>
        <Field label={t('staff.designation')} optionalLabel={t('common.optional')}><Input value={f.designation} onChange={(e) => setF({ ...f, designation: e.target.value })} /></Field>
      </form>
    </Dialog>
  );
}
