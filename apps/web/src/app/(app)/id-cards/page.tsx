'use client';

import { Button, Field, PageHeader, Select, Skeleton } from '@smartschool/ui';
import { Printer } from 'lucide-react';
import { useTranslations } from 'next-intl';
import QRCode from 'qrcode';
import { useEffect, useState } from 'react';
import { QueryState } from '@/components/query-state';
import type { ClassesResponse } from '@/lib/people-types';
import { useScopedQuery } from '@/lib/query';

interface Cards { school: { name: string; branch: string; phone: string | null; year: string }; cards: Array<{ id: string; name: string; line1: string; line2: string; guardian?: string | null; photoUrl: string | null; qr: string }> }

/** FR-CRT-03 printable ID cards: A4 sheets, 8 or 10 per page, photo and QR. */
export default function IdCardsPage() {
  const t = useTranslations();
  const classes = useScopedQuery<ClassesResponse>(['classes'], '/academics/classes');
  const sections = (classes.data?.classes ?? []).flatMap((c) => c.sections.map((s) => ({ id: s.id, label: `${c.name}-${s.name}` })));
  const [target, setTarget] = useState<string>('');
  const [perPage, setPerPage] = useState<8 | 10>(8);
  const pick = target || sections[0]?.id || '';
  const path = pick === 'staff' ? '/id-cards?kind=staff' : pick ? `/id-cards?sectionId=${pick}` : null;
  const q = useScopedQuery<Cards>(['id-cards', pick], path);
  return (
    <>
      <div className="print:hidden">
        <PageHeader title={t('idCards.title')} description={t('idCards.description')} actions={<Button onClick={() => window.print()} disabled={!q.data?.cards.length}><Printer />{t('idCards.print')}</Button>} />
        <div className="mb-4 flex flex-wrap gap-3">
          <Field label={t('idCards.for')}><Select value={pick} onChange={(e) => setTarget(e.target.value)}>{sections.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}<option value="staff">{t('nav.staff')}</option></Select></Field>
          <Field label={t('idCards.perPage')}><Select value={String(perPage)} onChange={(e) => setPerPage(Number(e.target.value) as 8 | 10)}>{[8, 10].map((n) => <option key={n} value={n}>{n}</option>)}</Select></Field>
        </div>
      </div>
      <QueryState isLoading={q.isLoading || classes.isLoading} error={q.error} skeleton={<Skeleton className="h-96" />}>
        {q.data ? (
          <div className={`grid gap-[4mm] print:gap-[3mm] ${perPage === 8 ? 'grid-cols-2' : 'grid-cols-2'}`} style={{ gridAutoRows: perPage === 8 ? '64mm' : '52mm' }}>
            {q.data.cards.map((c, i) => <IdCard key={c.id} card={c} school={q.data!.school} breakAfter={(i + 1) % perPage === 0} />)}
          </div>
        ) : null}
      </QueryState>
    </>
  );
}

function IdCard({ card, school, breakAfter }: { card: Cards['cards'][number]; school: Cards['school']; breakAfter: boolean }) {
  const t = useTranslations();
  const [qr, setQr] = useState<string | null>(null);
  useEffect(() => {
    void QRCode.toDataURL(card.qr, { margin: 0, width: 96 }).then(setQr);
  }, [card.qr]);
  return (
    <div className={`flex flex-col overflow-hidden rounded-lg border border-border bg-surface text-xs ${breakAfter ? 'print:break-after-page' : ''}`} style={{ breakInside: 'avoid' }}>
      <div className="bg-brand px-3 py-1.5 text-brand-foreground"><p className="truncate font-semibold">{school.name}</p><p className="truncate text-[10px] opacity-90">{`${school.branch}${school.year ? ` · ${school.year}` : ''}`}</p></div>
      <div className="flex flex-1 gap-3 p-3">
        <div className="grid size-20 shrink-0 place-items-center overflow-hidden rounded-md bg-surface-2 text-muted">
          {/* eslint-disable-next-line @next/next/no-img-element -- signed, short-lived URL */}
          {card.photoUrl ? <img src={card.photoUrl} alt="" className="size-full object-cover" /> : <span>{t('idCards.photo')}</span>}
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">{card.name}</p>
          <p className="truncate">{card.line1}</p>
          <p className="truncate text-muted">{card.line2}</p>
          {card.guardian ? <p className="truncate text-muted">{t('idCards.guardian', { name: card.guardian })}</p> : null}
          {school.phone ? <p className="truncate text-muted">{school.phone}</p> : null}
        </div>
        {/* eslint-disable-next-line @next/next/no-img-element -- generated data URL */}
        {qr ? <img src={qr} alt="" className="size-14 self-end" /> : null}
      </div>
    </div>
  );
}
