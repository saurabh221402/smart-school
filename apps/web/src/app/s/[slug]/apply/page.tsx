import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { ApplicationForm } from './application-form';

const API = process.env.API_INTERNAL_URL ?? 'http://localhost:4000';
interface FormInfo { school: string; branch: string; open: boolean; fee: number; classes: string[] }

async function load(slug: string): Promise<FormInfo | null> {
  const res = await fetch(`${API}/api/v1/public/sites/${encodeURIComponent(slug)}/application-form`, { cache: 'no-store' }).catch(() => null);
  return res?.ok ? ((await res.json()) as FormInfo) : null;
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const info = await load((await params).slug);
  const t = await getTranslations('apply');
  return { title: info ? t('metaTitle', { school: info.school }) : t('title') };
}

/** FR-ADM-03 public online admission application. */
export default async function ApplyPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const info = await load(slug);
  if (!info) notFound();
  const t = await getTranslations('apply');
  const fee = info.fee ? `₹${(info.fee / 100).toLocaleString('en-IN')}` : null;
  return (
    <main className="min-h-dvh bg-slate-50 px-4 py-10 text-slate-900">
      <div className="mx-auto grid max-w-2xl gap-6">
        <header>
          <p className="text-sm text-slate-600">{`${info.school} · ${info.branch}`}</p>
          <h1 className="mt-1 text-3xl font-bold">{t('title')}</h1>
          {info.open ? <p className="mt-2 text-slate-700">{fee ? t('introFee', { fee }) : t('intro')}</p> : null}
        </header>
        {info.open ? (
          <ApplicationForm
            slug={slug}
            classes={info.classes}
            labels={{
              child: t('child'), firstName: t('firstName'), lastName: t('lastName'), dob: t('dob'), gender: t('gender'), genders: { male: t('genders.male'), female: t('genders.female'), other: t('genders.other') },
              cls: t('cls'), previousSchool: t('previousSchool'), guardian: t('guardian'), guardianName: t('guardianName'), relation: t('relation'),
              relations: { father: t('relations.father'), mother: t('relations.mother'), guardian: t('relations.guardian') }, mobile: t('mobile'), email: t('email'),
              submit: fee ? t('submitPay', { fee }) : t('submit'), error: t('error'), consent: t('consent'),
            }}
          />
        ) : (
          <p className="rounded-xl bg-white p-6 shadow">{t('closed')}</p>
        )}
      </div>
    </main>
  );
}
