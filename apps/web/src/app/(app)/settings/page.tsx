'use client';

import { Badge, Button, Card, CardBody, CardHeader, Input, PageHeader, Select, Skeleton, Switch, toast } from '@smartschool/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2 } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { type ReactNode, useState } from 'react';
import { QueryState, useErrorMessage } from '@/components/query-state';
import { api } from '@/lib/api';
import { can } from '@/lib/nav';
import { useSession } from '@/lib/session';
import { useShellContext } from '@/lib/use-context';

interface SettingRow {
  key: string;
  group: string;
  control: 'toggle' | 'number' | 'time' | 'select' | 'multiselect' | 'text' | 'json';
  options?: string[];
  scopes: string[];
  i18nKey: string;
  default: unknown;
  value: unknown;
  source: 'default' | 'platform' | 'organization' | 'branch';
}

const GROUP_ORDER = ['general', 'attendance', 'fees', 'communication', 'students', 'academics', 'security'] as const;
const isPaise = (key: string) => key.endsWith('Paise');

/**
 * Settings framework screen (FR-TEN-06): grouped, plain-language help, effective value and
 * where it comes from. Branch admins edit branch values; owners edit organization defaults.
 */
export default function SettingsPage() {
  const t = useTranslations();
  const { membershipId, branchId } = useSession();
  const ctx = useShellContext();
  const q = useQuery({ queryKey: ['settings', membershipId, branchId], queryFn: () => api<SettingRow[]>('/settings') });

  const level: 'branch' | 'organization' | null =
    ctx.data?.branchId && can(ctx.data, 'branch.settings.manage') ? 'branch' : can(ctx.data, 'org.settings.manage') ? 'organization' : null;

  const rows = (q.data ?? []).filter((r) => level && r.scopes.includes(level));
  const groups = GROUP_ORDER.map((g) => ({ g, items: rows.filter((r) => r.group === g) })).filter((x) => x.items.length > 0);

  return (
    <>
      <PageHeader
        title={t('settings.title')}
        description={level === 'organization' ? t('settingsPage.orgLevelHelp') : t('settingsPage.branchLevelHelp')}
        actions={
          <Button asChild variant="secondary">
            <Link href="/settings/school">
              <Building2 />
              {t('settingsPage.schoolSetup')}
            </Link>
          </Button>
        }
      />
      <QueryState isLoading={q.isLoading || ctx.isLoading} error={q.error ?? ctx.error} retry={() => void q.refetch()} skeleton={<Skeleton className="h-96" />}>
        <div className="grid gap-5">
          {level === 'branch' ? <CreditsCard /> : null}
          {groups.map(({ g, items }) => (
            <Card key={g}>
              <CardHeader title={t(`settingsPage.groups.${g}`)} />
              <CardBody className="divide-y divide-border">
                {items.map((row) => (
                  <SettingEditor key={`${row.key}:${JSON.stringify(row.value)}`} row={row} level={level!} />
                ))}
              </CardBody>
            </Card>
          ))}
        </div>
      </QueryState>
    </>
  );
}

function SettingEditor({ row, level }: { row: SettingRow; level: 'branch' | 'organization' }) {
  const t = useTranslations();
  const qc = useQueryClient();
  const errorMessage = useErrorMessage();
  // Remounted (via key) whenever the saved value changes, so the draft starts fresh.
  const [draft, setDraft] = useState<unknown>(row.value);

  const save = useMutation({
    mutationFn: (value: unknown) => api(`/settings/${level}/${row.key}`, { method: 'PUT', body: { value } }),
    onSuccess: () => {
      toast.success(t('settingsPage.saved'));
      void qc.invalidateQueries({ queryKey: ['settings'] });
    },
    onError: (e) => {
      toast.error(errorMessage(e));
      setDraft(row.value);
    },
  });
  const reset = useMutation({
    mutationFn: () => api(`/settings/${level}/${row.key}`, { method: 'DELETE' }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['settings'] }),
  });

  const label = t(`${row.i18nKey}.label` as 'settings.attendanceMode.label');
  const help = t(`${row.i18nKey}.help` as 'settings.attendanceMode.help');
  const commit = (v: unknown) => {
    if (JSON.stringify(v) !== JSON.stringify(row.value)) save.mutate(v);
  };
  const optionLabel = (o: string) => (t.has(`settingsPage.options.${o}` as 'settingsPage.options.daily') ? t(`settingsPage.options.${o}` as 'settingsPage.options.daily') : o);

  let control: ReactNode;
  switch (row.control) {
    case 'toggle':
      control = <Switch checked={draft === true} onCheckedChange={(v) => { setDraft(v); commit(v); }} aria-label={label} />;
      break;
    case 'select':
      control = (
        <Select className="w-auto min-w-40" value={String(draft)} aria-label={label} onChange={(e) => { setDraft(e.target.value); commit(e.target.value); }}>
          {(row.options ?? []).map((o) => <option key={o} value={o}>{optionLabel(o)}</option>)}
        </Select>
      );
      break;
    case 'multiselect':
      control = (
        <div className="flex flex-wrap gap-3">
          {(row.options ?? []).map((o) => {
            const numeric = Array.isArray(row.default) && typeof (row.default as unknown[])[0] === 'number' || row.key.endsWith('Days');
            const val: string | number = numeric ? Number(o) : o;
            const selected = Array.isArray(draft) && (draft as Array<string | number>).includes(val);
            return (
              <label key={o} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="size-4 accent-[var(--brand)]"
                  checked={selected}
                  onChange={() => {
                    const cur = Array.isArray(draft) ? (draft as Array<string | number>) : [];
                    const next = selected ? cur.filter((x) => x !== val) : [...cur, val];
                    setDraft(next);
                    if (next.length > 0 || numeric) commit(next);
                  }}
                />
                {numeric ? t(`settingsPage.weekdays.${o as '0'}`) : optionLabel(o)}
              </label>
            );
          })}
        </div>
      );
      break;
    case 'time':
      control = <Input type="time" className="w-32" value={String(draft)} aria-label={label} onChange={(e) => setDraft(e.target.value)} onBlur={() => commit(draft)} />;
      break;
    case 'number': {
      const shown = isPaise(row.key) ? Number(draft) / 100 : Number(draft);
      control = (
        <Input
          type="number"
          inputMode="numeric"
          className="w-32"
          value={Number.isFinite(shown) ? shown : ''}
          aria-label={label}
          onChange={(e) => setDraft(isPaise(row.key) ? Math.round(Number(e.target.value) * 100) : Number(e.target.value))}
          onBlur={() => commit(draft)}
        />
      );
      break;
    }
    case 'json': {
      const v = (draft ?? {}) as { start?: string; end?: string };
      control = (
        <div className="flex items-center gap-2">
          <Input type="time" className="w-28" value={v.start ?? ''} aria-label={t('settingsPage.from')} onChange={(e) => setDraft({ ...v, start: e.target.value })} onBlur={() => commit(draft)} />
          <span className="text-muted">–</span>
          <Input type="time" className="w-28" value={v.end ?? ''} aria-label={t('settingsPage.to')} onChange={(e) => setDraft({ ...v, end: e.target.value })} onBlur={() => commit(draft)} />
        </div>
      );
      break;
    }
    default:
      control = <Input className="sm:w-72" value={String(draft ?? '')} aria-label={label} onChange={(e) => setDraft(e.target.value)} onBlur={() => commit(draft)} />;
  }

  const overriddenHere = row.source === level;
  return (
    <div className="flex flex-col gap-3 py-4 first:pt-1 last:pb-1 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0 sm:max-w-[60%]">
        <div className="flex flex-wrap items-center gap-2">
          <p className="font-medium">{label}</p>
          <Badge tone={overriddenHere ? 'brand' : 'neutral'}>{t(`settingsPage.source.${row.source}`)}</Badge>
        </div>
        <p className="mt-1 text-sm text-muted">{help}</p>
      </div>
      <div className="flex items-center gap-2">
        {control}
        {overriddenHere ? (
          <Button variant="ghost" size="sm" onClick={() => reset.mutate()} loading={reset.isPending}>
            {t('settingsPage.reset')}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

interface Credits { balance: number; allowance: number; usedLast30Days: number; recent: Array<{ id: string; delta: number; reason: string; createdAt: string }> }

/** FR-COM-03 messaging credit balance for the branch. */
function CreditsCard() {
  const t = useTranslations();
  const { membershipId, branchId } = useSession();
  const q = useQuery({ queryKey: ['credits', membershipId, branchId], queryFn: () => api<Credits>('/credits') });
  const c = q.data;
  const pct = c && c.allowance > 0 ? Math.max(0, Math.min(100, Math.round((c.balance / c.allowance) * 100))) : 0;
  return (
    <Card>
      <CardHeader title={t('credits.title')} description={t('credits.help')} />
      <CardBody>
        <QueryState isLoading={q.isLoading} error={q.error} skeleton={<Skeleton className="h-16" />}>
          {c ? (
            <div className="grid gap-3">
              <div className="flex items-end justify-between">
                <p className="text-3xl font-semibold tabular-nums">{c.balance.toLocaleString('en-IN')}</p>
                <p className="text-sm text-muted">{t('credits.used30', { n: c.usedLast30Days.toLocaleString('en-IN') })}</p>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-surface-2"><div className={`h-full ${pct <= 10 ? 'bg-danger' : 'bg-brand'}`} style={{ width: `${pct}%` }} /></div>
              <p className="text-xs text-muted">{t('credits.ofAllowance', { allowance: c.allowance.toLocaleString('en-IN') })}</p>
            </div>
          ) : null}
        </QueryState>
      </CardBody>
    </Card>
  );
}
