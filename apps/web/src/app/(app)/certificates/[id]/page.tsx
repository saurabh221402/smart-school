'use client';

import { Button, Skeleton } from '@smartschool/ui';
import { Printer } from 'lucide-react';
import { useParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import QRCode from 'qrcode';
import { useEffect, useState } from 'react';
import { QueryState } from '@/components/query-state';
import { inr } from '@/lib/fees';
import { ddmmyyyy } from '@/lib/people-types';
import { useScopedQuery } from '@/lib/query';

interface Cert {
  id: string;
  type: 'transfer' | 'bonafide' | 'character' | 'fee';
  serialNo: string;
  verifyToken: string;
  issuedAt: string;
  cancelled: boolean;
  data: Record<string, string | number | null>;
  school: { name: string; branch: string; board: string; address: { line1?: string; city?: string } };
}

/** FR-CRT-01 printable certificate with serial number and verification QR. */
export default function CertificatePage() {
  const t = useTranslations();
  const { id } = useParams<{ id: string }>();
  const q = useScopedQuery<Cert>(['certificate', id], `/certificates/${id}`);
  const [qr, setQr] = useState<string | null>(null);
  useEffect(() => {
    if (q.data) void QRCode.toDataURL(`${window.location.origin}/api/v1/certificates/verify/${q.data.verifyToken}`, { margin: 0, width: 110 }).then(setQr);
  }, [q.data]);
  const c = q.data;
  const d = c?.data ?? {};
  const v = (k: string) => (d[k] === null || d[k] === undefined || d[k] === '' ? '—' : String(d[k]));
  return (
    <QueryState isLoading={q.isLoading} error={q.error} skeleton={<Skeleton className="h-96" />}>
      {c ? (
        <>
          <div className="mb-4 flex justify-end print:hidden"><Button variant="secondary" onClick={() => window.print()}><Printer />{t('attendance.print')}</Button></div>
          <article className="mx-auto max-w-2xl rounded-lg border border-border bg-white p-8 text-black print:border-0">
            <header className="border-b-2 border-black pb-3 text-center">
              <h1 className="text-2xl font-bold uppercase tracking-wide">{c.school.name}</h1>
              <p className="text-sm">{`${c.school.branch} · ${[c.school.address.line1, c.school.address.city].filter(Boolean).join(', ')}`}</p>
              <p className="text-xs">{t('certificates.affiliated', { board: c.school.board })}</p>
            </header>
            <div className="mt-4 flex justify-between text-sm"><span className="font-mono">{`${t('certificates.serial')}: ${c.serialNo}`}</span><span>{`${t('school.date')}: ${ddmmyyyy(c.issuedAt)}`}</span></div>
            <h2 className="mt-6 text-center text-xl font-semibold underline">{t(`certificates.titles.${c.type}`)}</h2>
            {c.type === 'transfer' ? (
              <dl className="mt-6 grid grid-cols-[14rem_1fr] gap-y-2 text-sm">
                {[
                  ['studentName', 'certificates.fields.studentName'], ['father', 'certificates.fields.father'], ['mother', 'certificates.fields.mother'], ['dob', 'certificates.fields.dob'],
                  ['admissionNo', 'certificates.fields.admissionNo'], ['admittedOn', 'certificates.fields.admittedOn'], ['className', 'certificates.fields.className'], ['leftOn', 'certificates.fields.leftOn'],
                  ['leftReason', 'certificates.fields.leftReason'], ['conduct', 'certificates.fields.conduct'], ['apaarId', 'certificates.fields.apaarId'], ['pen', 'certificates.fields.pen'],
                ].map(([k, label]) => (
                  <div key={k} className="contents"><dt className="font-medium">{t(label as 'certificates.fields.studentName')}</dt><dd className="border-b border-dotted border-black/40">{['dob', 'admittedOn', 'leftOn'].includes(k!) ? ddmmyyyy(v(k!) === '—' ? null : v(k!)) || '—' : v(k!)}</dd></div>
                ))}
              </dl>
            ) : (
              <p className="mt-8 text-justify leading-8">
                {c.type === 'fee'
                  ? t('certificates.body.fee', { name: v('studentName'), className: v('className'), fy: v('financialYear'), total: inr(Number(d.totalPaid ?? 0)), tuition: inr(Number(d.tuitionPaid ?? 0)) })
                  : t(`certificates.body.${c.type}`, { name: v('studentName'), father: v('father'), className: v('className'), admissionNo: v('admissionNo'), dob: ddmmyyyy(v('dob') === '—' ? null : v('dob')) || '—' })}
              </p>
            )}
            <footer className="mt-16 flex items-end justify-between">
              {/* eslint-disable-next-line @next/next/no-img-element -- generated data URL */}
              {qr ? <img src={qr} alt={t('fees.scanToVerify')} className="size-24" /> : <span />}
              <div className="text-center text-sm"><div className="mb-1 h-10" /><p className="border-t border-black pt-1">{t('certificates.principal')}</p></div>
            </footer>
            {c.cancelled ? <p className="mt-4 text-center font-semibold text-red-700">{t('fees.cancelled')}</p> : null}
          </article>
        </>
      ) : null}
    </QueryState>
  );
}
