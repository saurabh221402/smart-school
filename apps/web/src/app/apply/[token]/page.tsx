import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';

const API = process.env.API_INTERNAL_URL ?? 'http://localhost:4000';
interface Status { number: string; status: 'pending_payment' | 'submitted' | 'approved' | 'rejected'; fee: number; paid: boolean; childName: string; classSought: string; school: string; checkoutUrl: string | null }

export const metadata: Metadata = { robots: { index: false } };

/** FR-ADM-03 application status for the parent (link from the acknowledgement; no login). */
export default async function ApplicationStatusPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const res = await fetch(`${API}/api/v1/public/applications/${encodeURIComponent(token)}`, { cache: 'no-store' }).catch(() => null);
  if (!res?.ok) notFound();
  const s = (await res.json()) as Status;
  const t = await getTranslations('apply');
  const fee = `₹${(s.fee / 100).toLocaleString('en-IN')}`;
  return (
    <main className="grid min-h-dvh place-items-center bg-slate-50 px-4 py-10 text-slate-900">
      <div className="w-full max-w-md rounded-xl bg-white p-6 shadow">
        <p className="text-sm text-slate-600">{s.school}</p>
        <h1 className="mt-1 text-2xl font-bold">{t('statusTitle')}</h1>
        <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
          <div><dt className="text-slate-500">{t('number')}</dt><dd className="font-medium">{s.number}</dd></div>
          <div><dt className="text-slate-500">{t('cls')}</dt><dd className="font-medium">{s.classSought}</dd></div>
          <div className="col-span-2"><dt className="text-slate-500">{t('child')}</dt><dd className="font-medium">{s.childName}</dd></div>
        </dl>
        <p className="mt-5 rounded-lg bg-slate-100 p-4 font-medium">{t(`status.${s.status}`)}</p>
        {s.fee > 0 ? <p className="mt-3 text-sm text-slate-700">{s.paid ? t('feePaid', { fee }) : t('feeDue', { fee })}</p> : null}
        {s.checkoutUrl ? <a href={s.checkoutUrl} className="mt-4 block rounded-lg bg-blue-700 px-4 py-3 text-center font-semibold text-white">{t('payNow', { fee })}</a> : null}
      </div>
    </main>
  );
}
