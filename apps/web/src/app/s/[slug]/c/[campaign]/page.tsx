import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { siteBase, sitePrefix } from '@/lib/site-url';
import { EnquiryForm } from '../../enquiry-form';

const API = process.env.API_INTERNAL_URL ?? 'http://localhost:4000';
interface Site { slug: string; school: string; branch: string; brandColor: string; customDomain: string | null; logoUrl: string | null }
interface Campaign { slug: string; title: string; headline: string; body: string | null; offer: string | null; classes: string[]; endsOn: string }

async function load(slug: string, campaign: string) {
  const [s, c] = await Promise.all([
    fetch(`${API}/api/v1/public/sites/${encodeURIComponent(slug)}`, { next: { revalidate: 60 } }).catch(() => null),
    fetch(`${API}/api/v1/public/sites/${encodeURIComponent(slug)}/campaigns/${encodeURIComponent(campaign)}`, { next: { revalidate: 60 } }).catch(() => null),
  ]);
  if (!s?.ok || !c?.ok) return null;
  return { site: (await s.json()) as Site, campaign: (await c.json()) as Campaign };
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string; campaign: string }> }): Promise<Metadata> {
  const { slug, campaign } = await params;
  const d = await load(slug, campaign);
  if (!d) return {};
  const url = `${siteBase(d.site.slug, d.site.customDomain)}/c/${d.campaign.slug}`;
  return { title: `${d.campaign.title} · ${d.site.school}`, description: d.campaign.headline, alternates: { canonical: url }, openGraph: { title: d.campaign.title, description: d.campaign.headline, url, images: d.site.logoUrl ? [d.site.logoUrl] : undefined } };
}

/** FR-WEB-03 admission-season landing page: one message, one form; enquiries are attributed to the campaign. */
export default async function CampaignPage({ params }: { params: Promise<{ slug: string; campaign: string }> }) {
  const { slug, campaign } = await params;
  const d = await load(slug, campaign);
  if (!d) notFound();
  const t = await getTranslations('site');
  const prefix = await sitePrefix(slug);
  const { site, campaign: c } = d;
  return (
    <main className="min-h-dvh bg-white text-slate-800">
      <section style={{ background: site.brandColor }} className="text-white">
        <div className="mx-auto grid max-w-5xl gap-8 px-5 py-12 md:grid-cols-2 md:items-center">
          <div>
            <a href={prefix || '/'} className="text-sm opacity-90 hover:underline">{`${site.school} · ${site.branch}`}</a>
            <h1 className="mt-3 text-4xl font-bold leading-tight">{c.headline}</h1>
            {c.offer ? <p className="mt-4 inline-block rounded-lg bg-white/15 px-3 py-2 font-semibold">{c.offer}</p> : null}
            {c.classes.length ? <p className="mt-4 opacity-90">{t('campaignClasses', { classes: c.classes.join(', ') })}</p> : null}
            <p className="mt-2 text-sm opacity-80">{t('campaignUntil', { date: c.endsOn.split('-').reverse().join('-') })}</p>
          </div>
          <EnquiryForm
            slug={site.slug}
            campaign={c.slug}
            color={site.brandColor}
            labels={{ title: t('form.title'), child: t('form.child'), cls: t('form.cls'), guardian: t('form.guardian'), mobile: t('form.mobile'), message: t('form.message'), visit: t('form.visit'), optIn: t('form.optIn'), send: t('form.send'), thanks: t('form.thanks'), error: t('form.error') }}
          />
        </div>
      </section>
      {c.body ? <section className="mx-auto max-w-3xl whitespace-pre-line px-5 py-10 leading-relaxed">{c.body}</section> : null}
    </main>
  );
}
