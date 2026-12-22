'use client';

import { Badge } from '@smartschool/ui';
import { useTranslations } from 'next-intl';
import QRCode from 'qrcode';
import { useEffect, useState } from 'react';
import { inr } from '@/lib/fees';
import { ddmmyyyy } from '@/lib/people-types';

export interface ReceiptData {
  number: string;
  verifyToken: string;
  issuedAt: string;
  cancelled: boolean;
  cancelReason: string | null;
  school: { name: string; branch: string; address: { line1?: string; city?: string; pincode?: string }; phone: string | null; gstin: string | null };
  student: { name: string; admissionNo?: string; section: string | null };
  payment: { amount: number; amountInWords: string; mode: string; reference: string | null; chequeNo: string | null; chequeBank: string | null; receivedOn: string | null };
  items: Array<{ invoice: string; title: string; amount: number }>;
}

/** FR-FEE-08 printable receipt: logo/name, number, student, lines, mode, amount in words, QR to verify. */
export function ReceiptView({ r }: { r: ReceiptData }) {
  const t = useTranslations();
  const [qr, setQr] = useState<string | null>(null);
  useEffect(() => {
    void QRCode.toDataURL(`${window.location.origin}/r/${r.verifyToken}`, { margin: 0, width: 120 }).then(setQr);
  }, [r.verifyToken]);
  return (
    <article className="mx-auto w-full max-w-2xl rounded-lg border border-border bg-white p-6 text-black print:border-0 print:p-0">
      <header className="flex items-start justify-between gap-4 border-b border-black/10 pb-4">
        <div>
          <h1 className="text-xl font-bold">{r.school.name}</h1>
          <p className="text-sm">{r.school.branch}</p>
          <p className="text-xs text-black/60">{[r.school.address.line1, r.school.address.city, r.school.address.pincode].filter(Boolean).join(', ')}{r.school.phone ? ` · ${r.school.phone}` : ''}</p>
          {r.school.gstin ? <p className="text-xs text-black/60">{`GSTIN ${r.school.gstin}`}</p> : null}
        </div>
        {/* eslint-disable-next-line @next/next/no-img-element -- generated data URL */}
        {qr ? <img src={qr} alt={t('fees.scanToVerify')} className="size-24" /> : null}
      </header>
      <div className="mt-4 flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-lg font-semibold">{t('fees.feeReceipt')}{r.cancelled ? <Badge tone="bad" className="ml-2">{t('fees.cancelled')}</Badge> : null}</p>
        <p className="font-mono text-sm">{r.number}</p>
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-1 text-sm">
        <dt className="text-black/60">{t('students.name')}</dt><dd>{r.student.name}</dd>
        {r.student.admissionNo ? <><dt className="text-black/60">{t('students.admissionNo')}</dt><dd>{r.student.admissionNo}</dd></> : null}
        <dt className="text-black/60">{t('students.classSection')}</dt><dd>{r.student.section ?? '–'}</dd>
        <dt className="text-black/60">{t('school.date')}</dt><dd>{ddmmyyyy(r.payment.receivedOn ?? r.issuedAt)}</dd>
        <dt className="text-black/60">{t('fees.mode')}</dt><dd>{t(`fees.modes.${r.payment.mode as 'cash'}`)}{r.payment.chequeNo ? ` · ${r.payment.chequeNo} ${r.payment.chequeBank ?? ''}` : ''}{r.payment.reference ? ` · ${r.payment.reference}` : ''}</dd>
      </dl>
      <table className="mt-4 w-full text-sm">
        <thead><tr className="border-b border-black/20 text-left"><th className="py-1">{t('fees.particulars')}</th><th className="py-1 text-right">{t('fees.amount')}</th></tr></thead>
        <tbody>
          {r.items.map((i) => <tr key={i.invoice} className="border-b border-black/10"><td className="py-1">{`${i.title} (${i.invoice})`}</td><td className="py-1 text-right tabular-nums">{inr(i.amount)}</td></tr>)}
          <tr className="font-semibold"><td className="py-2">{t('fees.total')}</td><td className="py-2 text-right tabular-nums">{inr(r.payment.amount)}</td></tr>
        </tbody>
      </table>
      <p className="mt-2 text-sm italic">{r.payment.amountInWords}</p>
      {r.cancelled ? <p className="mt-2 text-sm text-red-700">{t('fees.cancelledBecause', { reason: r.cancelReason ?? '' })}</p> : null}
      <footer className="mt-8 flex items-end justify-between text-xs text-black/60">
        <span>{t('fees.computerGenerated')}</span>
        <span>{t('app.poweredBy')}</span>
      </footer>
    </article>
  );
}
