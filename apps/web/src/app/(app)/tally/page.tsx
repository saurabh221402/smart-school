'use client';

import { Button, Card, CardBody, CardHeader, Field, Input, PageHeader, Skeleton, StatTile, toast } from '@smartschool/ui';
import { Download, FileCode2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { QueryState, useErrorMessage } from '@/components/query-state';
import { apiDownload } from '@/lib/api';
import { inr } from '@/lib/fees';
import { todayIso } from '@/lib/people-types';
import { useAction, useScopedQuery } from '@/lib/query';

interface Config { company: string; cashLedger: string; bankLedger: string; gatewayLedger: string; incomeGroup: string; headLedgers: Record<string, string>; heads: Array<{ code: string; name: string; ledger: string }> }
interface Summary { from: string; to: string; total: number; byMode: Array<{ mode: string; count: number; amount: number }> }

/** FR-FEE-13 Tally Prime export: ledger mapping, then download receipts for a date range. */
export default function TallyPage() {
  const t = useTranslations();
  const q = useScopedQuery<Config>(['tally-config'], '/tally/settings');
  return (
    <>
      <PageHeader title={t('tally.title')} description={t('tally.description')} />
      <QueryState isLoading={q.isLoading} error={q.error} skeleton={<Skeleton className="h-64" />}>
        {q.data ? (
          <div className="grid gap-4 lg:grid-cols-2">
            <ExportCard />
            <LedgerForm key={q.dataUpdatedAt} initial={q.data} />
          </div>
        ) : null}
      </QueryState>
    </>
  );
}

function ExportCard() {
  const t = useTranslations();
  const errorMessage = useErrorMessage();
  const [from, setFrom] = useState(todayIso());
  const [to, setTo] = useState(todayIso());
  const sum = useScopedQuery<Summary>(['tally-summary', from, to], `/tally/summary?from=${from}&to=${to}`);
  const download = async (path: string, name: string) => {
    try {
      await apiDownload(path, name);
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  return (
    <Card>
      <CardHeader title={t('tally.export')} description={t('tally.exportHelp')} />
      <CardBody className="grid gap-4">
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('settingsPage.from')}><Input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></Field>
          <Field label={t('settingsPage.to')}><Input type="date" value={to} min={from} max={todayIso()} onChange={(e) => setTo(e.target.value)} /></Field>
        </div>
        {sum.data ? (
          <div className="grid grid-cols-2 gap-3">
            <StatTile label={t('tally.receipts')} value={String(sum.data.byMode.reduce((n, m) => n + m.count, 0))} />
            <StatTile label={t('tally.amount')} value={inr(sum.data.total)} />
          </div>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => void download(`/tally/vouchers.xml?from=${from}&to=${to}`, `tally-receipts-${from}-to-${to}.xml`)} disabled={!sum.data?.total}><Download />{t('tally.downloadVouchers')}</Button>
          <Button variant="secondary" onClick={() => void download('/tally/masters.xml', 'tally-ledgers.xml')}><FileCode2 />{t('tally.downloadMasters')}</Button>
        </div>
        <ol className="list-decimal space-y-1 pl-5 text-sm text-muted">
          <li>{t('tally.steps.one')}</li>
          <li>{t('tally.steps.two')}</li>
          <li>{t('tally.steps.three')}</li>
        </ol>
      </CardBody>
    </Card>
  );
}

function LedgerForm({ initial }: { initial: Config }) {
  const t = useTranslations();
  const [f, setF] = useState({ company: initial.company, cashLedger: initial.cashLedger, bankLedger: initial.bankLedger, gatewayLedger: initial.gatewayLedger, incomeGroup: initial.incomeGroup });
  const [heads, setHeads] = useState<Record<string, string>>(Object.fromEntries(initial.heads.map((h) => [h.code, h.ledger])));
  const save = useAction(() => ({
    path: '/tally/settings', method: 'PUT',
    body: { ...f, headLedgers: Object.fromEntries(initial.heads.filter((h) => heads[h.code]?.trim() && heads[h.code]!.trim() !== h.name).map((h) => [h.code, heads[h.code]!.trim()])) },
  }), { invalidate: ['tally-config'], success: t('common.saved') });
  const field = (k: keyof typeof f) => <Field key={k} label={t(`tally.fields.${k}`)}><Input value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} maxLength={100} /></Field>;
  return (
    <Card>
      <CardHeader title={t('tally.ledgers')} description={t('tally.ledgersHelp')} />
      <CardBody className="grid gap-3">
        <div className="grid gap-3 sm:grid-cols-2">{(['company', 'cashLedger', 'bankLedger', 'gatewayLedger', 'incomeGroup'] as const).map(field)}</div>
        <p className="text-sm font-medium">{t('tally.headLedgers')}</p>
        <div className="grid gap-2">
          {initial.heads.map((h) => (
            <div key={h.code} className="grid grid-cols-[1fr_1fr] items-center gap-2 text-sm">
              <span className="truncate">{h.name}</span>
              <Input aria-label={t('tally.ledgerFor', { head: h.name })} value={heads[h.code] ?? ''} onChange={(e) => setHeads({ ...heads, [h.code]: e.target.value })} maxLength={100} />
            </div>
          ))}
        </div>
        <div><Button onClick={() => save.mutate()} loading={save.isPending}>{t('common.save')}</Button></div>
      </CardBody>
    </Card>
  );
}
