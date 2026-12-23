'use client';

import { Badge, Button, Card, CardBody, CardHeader, DataList, Dialog, EmptyState, Field, Input, PageHeader, Select, Skeleton, Switch, toast } from '@smartschool/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarPlus, Lock, Plus, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { type FormEvent, useState } from 'react';
import { QueryState, useErrorMessage } from '@/components/query-state';
import { api } from '@/lib/api';
import { can } from '@/lib/nav';
import { useSession } from '@/lib/session';
import { useShellContext } from '@/lib/use-context';

interface Year { id: string; name: string; startsOn: string; endsOn: string; isCurrent: boolean; status: 'planned' | 'open' | 'closed' }
interface Holiday { id: string; date: string; name: string; type: 'holiday' | 'working_saturday' | 'event' }
interface ModuleRow { key: string; optional: boolean; release: string; entitled: boolean; enabled: boolean }
interface Branch { id: string; code: string; name: string; board: string; archivedAt: string | null; paymentAccountId: string | null }

const ddmmyyyy = (iso: string) => iso.slice(0, 10).split('-').reverse().join('-');

export default function SchoolSetupPage() {
  const t = useTranslations();
  const ctx = useShellContext();
  const hasBranch = !!ctx.data?.branchId;
  return (
    <>
      <PageHeader title={t('school.title')} description={t('school.description')} />
      <QueryState isLoading={ctx.isLoading} error={ctx.error} skeleton={<Skeleton className="h-96" />}>
        <div className="grid gap-5">
          {can(ctx.data, 'org.settings.manage') ? <BranchesCard /> : null}
          {hasBranch ? (
            <>
              <YearsCard />
              <HolidaysCard />
              {can(ctx.data, 'branch.settings.manage') ? <ModulesCard /> : null}
            </>
          ) : (
            <EmptyState title={t('school.pickBranch')} body={t('home.branchesHelp')} />
          )}
        </div>
      </QueryState>
    </>
  );
}

function useKeys() {
  const { membershipId, branchId } = useSession();
  return (name: string) => [name, membershipId, branchId];
}

function BranchesCard() {
  const t = useTranslations();
  const key = useKeys();
  const qc = useQueryClient();
  const errorMessage = useErrorMessage();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ code: '', name: '', board: 'CBSE' });
  const [account, setAccount] = useState<{ id: string; value: string } | null>(null);
  const q = useQuery({ queryKey: key('branches'), queryFn: () => api<Branch[]>('/branches') });
  const saveAccount = useMutation({
    mutationFn: () => api(`/branches/${account!.id}/payment-account`, { method: 'PUT', body: { accountId: account!.value.trim() || null } }),
    onSuccess: () => { setAccount(null); toast.success(t('common.saved')); void qc.invalidateQueries({ queryKey: key('branches') }); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const create = useMutation({
    mutationFn: () => api<Branch>('/branches', { method: 'POST', body: form }),
    onSuccess: () => {
      setOpen(false);
      setForm({ code: '', name: '', board: 'CBSE' });
      toast.success(t('school.branchCreated'));
      void qc.invalidateQueries();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Card>
      <CardHeader title={t('nav.branches')} action={<Button size="sm" variant="secondary" onClick={() => setOpen(true)}><Plus />{t('school.addBranch')}</Button>} />
      <CardBody>
        <QueryState isLoading={q.isLoading} error={q.error}>
          <DataList
            rows={q.data ?? []}
            rowKey={(b) => b.id}
            columns={[
              { key: 'name', header: t('school.branchName'), cell: (b) => b.name },
              { key: 'code', header: t('school.branchCode'), cell: (b) => <span className="font-mono text-xs">{b.code}</span> },
              { key: 'board', header: t('school.board'), cell: (b) => b.board },
              {
                key: 'account', header: t('school.settlesTo'),
                cell: (b) => <button type="button" className="text-left text-xs underline-offset-2 hover:underline" onClick={() => setAccount({ id: b.id, value: b.paymentAccountId ?? '' })}>{b.paymentAccountId ?? t('school.mainAccount')}</button>,
              },
            ]}
          />
        </QueryState>
      </CardBody>
      {account ? (
        <Dialog open onOpenChange={(o) => !o && setAccount(null)} title={t('school.settlesTo')} description={t('school.settlesToHelp')} closeLabel={t('common.close')}
          footer={<Button onClick={() => saveAccount.mutate()} loading={saveAccount.isPending}>{t('common.save')}</Button>}>
          <Field label={t('school.linkedAccount')} hint={t('school.linkedAccountHint')}><Input value={account.value} onChange={(e) => setAccount({ ...account, value: e.target.value })} placeholder="acc_XXXXXXXXXXXXXX" /></Field>
        </Dialog>
      ) : null}
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title={t('school.addBranch')}
        closeLabel={t('common.close')}
        footer={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)}>{t('common.cancel')}</Button>
            <Button form="branch-form" type="submit" loading={create.isPending}>{t('common.save')}</Button>
          </>
        }
      >
        <form id="branch-form" className="grid gap-4" onSubmit={(e: FormEvent) => { e.preventDefault(); create.mutate(); }}>
          <Field label={t('school.branchName')}>
            <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required minLength={2} />
          </Field>
          <Field label={t('school.branchCode')} hint={t('school.branchCodeHint')}>
            <Input value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })} required pattern="[A-Za-z0-9-]+" maxLength={20} />
          </Field>
          <Field label={t('school.board')}>
            <Select value={form.board} onChange={(e) => setForm({ ...form, board: e.target.value })}>
              {['CBSE', 'ICSE', 'STATE', 'IB', 'CAMBRIDGE', 'OTHER'].map((b) => <option key={b} value={b}>{b}</option>)}
            </Select>
          </Field>
        </form>
      </Dialog>
    </Card>
  );
}

function YearsCard() {
  const t = useTranslations();
  const key = useKeys();
  const qc = useQueryClient();
  const ctx = useShellContext();
  const errorMessage = useErrorMessage();
  const canManage = can(ctx.data, 'academics.manage');
  const [open, setOpen] = useState(false);
  const thisYear = new Date().getMonth() >= 3 ? new Date().getFullYear() : new Date().getFullYear() - 1;
  const [form, setForm] = useState({ name: `${thisYear}-${String(thisYear + 1).slice(2)}`, startsOn: `${thisYear}-04-01`, endsOn: `${thisYear + 1}-03-31`, isCurrent: true });
  const q = useQuery({ queryKey: key('years'), queryFn: () => api<Year[]>('/academic-years') });
  const refresh = () => void qc.invalidateQueries();
  const onError = (e: unknown) => toast.error(errorMessage(e));
  const create = useMutation({ mutationFn: () => api('/academic-years', { method: 'POST', body: form }), onSuccess: () => { setOpen(false); refresh(); }, onError });
  const setCurrent = useMutation({ mutationFn: (id: string) => api(`/academic-years/${id}/set-current`, { method: 'POST' }), onSuccess: refresh, onError });
  const close = useMutation({ mutationFn: (id: string) => api(`/academic-years/${id}/close`, { method: 'POST' }), onSuccess: refresh, onError });

  return (
    <Card id="years">
      <CardHeader title={t('school.years')} description={t('school.yearsHelp')} action={canManage ? <Button size="sm" variant="secondary" onClick={() => setOpen(true)}><Plus />{t('school.addYear')}</Button> : null} />
      <CardBody>
        <QueryState isLoading={q.isLoading} error={q.error}>
          <DataList
            rows={q.data ?? []}
            rowKey={(y) => y.id}
            empty={<EmptyState title={t('school.noYears')} />}
            columns={[
              { key: 'name', header: t('school.yearName'), cell: (y) => <span className="flex items-center gap-2">{y.name}{y.isCurrent ? <Badge tone="good">{t('school.current')}</Badge> : null}{y.status === 'closed' ? <Badge><Lock className="size-3" />{t('school.closed')}</Badge> : null}</span> },
              { key: 'dates', header: t('school.dates'), cell: (y) => `${ddmmyyyy(y.startsOn)} → ${ddmmyyyy(y.endsOn)}` },
              {
                key: 'actions',
                header: '',
                align: 'right',
                cell: (y) =>
                  canManage && y.status !== 'closed' ? (
                    <span className="inline-flex gap-1">
                      {!y.isCurrent ? <Button size="sm" variant="ghost" onClick={() => setCurrent.mutate(y.id)}>{t('school.makeCurrent')}</Button> : null}
                      <Button size="sm" variant="ghost" onClick={() => { if (window.confirm(t('school.closeConfirm'))) close.mutate(y.id); }}>{t('school.closeYear')}</Button>
                    </span>
                  ) : null,
              },
            ]}
          />
        </QueryState>
      </CardBody>
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title={t('school.addYear')}
        closeLabel={t('common.close')}
        footer={<><Button variant="secondary" onClick={() => setOpen(false)}>{t('common.cancel')}</Button><Button form="year-form" type="submit" loading={create.isPending}>{t('common.save')}</Button></>}
      >
        <form id="year-form" className="grid gap-4" onSubmit={(e: FormEvent) => { e.preventDefault(); create.mutate(); }}>
          <Field label={t('school.yearName')} hint={t('school.yearNameHint')}>
            <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} pattern="\d{4}-\d{2}" required />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('settingsPage.from')}><Input type="date" value={form.startsOn} onChange={(e) => setForm({ ...form, startsOn: e.target.value })} required /></Field>
            <Field label={t('settingsPage.to')}><Input type="date" value={form.endsOn} onChange={(e) => setForm({ ...form, endsOn: e.target.value })} required /></Field>
          </div>
          <label className="flex items-center gap-3 text-sm"><Switch checked={form.isCurrent} onCheckedChange={(v) => setForm({ ...form, isCurrent: v })} />{t('school.makeCurrent')}</label>
        </form>
      </Dialog>
    </Card>
  );
}

function HolidaysCard() {
  const t = useTranslations();
  const key = useKeys();
  const qc = useQueryClient();
  const ctx = useShellContext();
  const errorMessage = useErrorMessage();
  const canManage = can(ctx.data, 'academics.manage');
  const y = new Date().getMonth() >= 3 ? new Date().getFullYear() : new Date().getFullYear() - 1;
  const range = { from: `${y}-04-01`, to: `${y + 1}-03-31` };
  const [form, setForm] = useState({ date: '', name: '', type: 'holiday' });
  const q = useQuery({ queryKey: [...key('holidays'), range.from], queryFn: () => api<Holiday[]>(`/holidays?from=${range.from}&to=${range.to}`) });
  const refresh = () => void qc.invalidateQueries({ queryKey: ['holidays'] });
  const add = useMutation({ mutationFn: () => api('/holidays', { method: 'POST', body: form }), onSuccess: () => { setForm({ date: '', name: '', type: 'holiday' }); refresh(); }, onError: (e) => toast.error(errorMessage(e)) });
  const remove = useMutation({ mutationFn: (id: string) => api(`/holidays/${id}`, { method: 'DELETE' }), onSuccess: refresh, onError: (e) => toast.error(errorMessage(e)) });

  return (
    <Card id="holidays">
      <CardHeader title={t('school.holidays')} description={t('school.holidaysHelp')} />
      <CardBody className="grid gap-4">
        {canManage ? (
          <form className="grid gap-3 sm:grid-cols-[10rem_1fr_10rem_auto] sm:items-end" onSubmit={(e: FormEvent) => { e.preventDefault(); add.mutate(); }}>
            <Field label={t('school.date')}><Input type="date" value={form.date} min={range.from} max={range.to} onChange={(e) => setForm({ ...form, date: e.target.value })} required /></Field>
            <Field label={t('school.holidayName')}><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required /></Field>
            <Field label={t('school.type')}>
              <Select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
                <option value="holiday">{t('school.types.holiday')}</option>
                <option value="working_saturday">{t('school.types.working_saturday')}</option>
                <option value="event">{t('school.types.event')}</option>
              </Select>
            </Field>
            <Button type="submit" loading={add.isPending}><CalendarPlus />{t('school.add')}</Button>
          </form>
        ) : null}
        <QueryState isLoading={q.isLoading} error={q.error}>
          <DataList
            rows={q.data ?? []}
            rowKey={(h) => h.id}
            empty={<EmptyState title={t('school.noHolidays')} />}
            columns={[
              { key: 'date', header: t('school.date'), cell: (h) => <span className="tabular-nums">{ddmmyyyy(h.date)}</span> },
              { key: 'name', header: t('school.holidayName'), cell: (h) => h.name },
              { key: 'type', header: t('school.type'), cell: (h) => <Badge tone={h.type === 'holiday' ? 'warn' : 'brand'}>{t(`school.types.${h.type}`)}</Badge> },
              { key: 'x', header: '', align: 'right', cell: (h) => (canManage ? <Button size="icon" variant="ghost" aria-label={t('common.delete')} onClick={() => remove.mutate(h.id)}><Trash2 /></Button> : null) },
            ]}
          />
        </QueryState>
      </CardBody>
    </Card>
  );
}

function ModulesCard() {
  const t = useTranslations();
  const key = useKeys();
  const qc = useQueryClient();
  const errorMessage = useErrorMessage();
  const q = useQuery({ queryKey: key('modules'), queryFn: () => api<ModuleRow[]>('/modules') });
  const toggle = useMutation({
    mutationFn: (m: { key: string; enabled: boolean }) => api(`/modules/${m.key}`, { method: 'PUT', body: { enabled: m.enabled } }),
    onSuccess: () => void qc.invalidateQueries(),
    onError: (e) => toast.error(errorMessage(e)),
  });
  const optional = (q.data ?? []).filter((m) => m.optional);
  return (
    <Card>
      <CardHeader title={t('school.modules')} description={t('school.modulesHelp')} />
      <CardBody>
        <QueryState isLoading={q.isLoading} error={q.error}>
          <ul className="divide-y divide-border">
            {optional.map((m) => (
              <li key={m.key} className="flex items-center justify-between gap-3 py-3">
                <span>
                  <span className="font-medium">{t(`modules.${m.key}` as 'modules.website')}</span>
                  {!m.entitled ? <Badge className="ml-2" tone="warn">{t('school.notInPlan')}</Badge> : null}
                </span>
                <Switch checked={m.enabled} disabled={!m.entitled || toggle.isPending} onCheckedChange={(enabled) => toggle.mutate({ key: m.key, enabled })} aria-label={t(`modules.${m.key}` as 'modules.website')} />
              </li>
            ))}
          </ul>
        </QueryState>
      </CardBody>
    </Card>
  );
}
