import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { siteBase, sitePrefix } from '@/lib/site-url';
import { EnquiryForm } from './enquiry-form';

interface PublicSite {
  slug: string;
  school: string;
  branch: string;
  board: string;
  address: { line1?: string; city?: string; state?: string; pincode?: string };
  phone: string | null;
  email: string | null;
  brandColor: string;
  tagline: string | null;
  about: string | null;
  principalMessage: string | null;
  facilities: string[];
  admissionInfo: string | null;
  feeInfo: string | null;
  mapUrl: string | null;
  events: Array<{ title: string; type: string; startsOn: string; endsOn: string }>;
  holidays: Array<{ name: string; date: string }>;
  academics: string | null;
  resultsHighlights: string | null;
  logoUrl: string | null;
  gallery: string[];
  notices: Array<{ title: string; titleHi: string | null; body: string; bodyHi: string | null; date: string | null }>;
  otherBranches: Array<{ slug: string; name: string }>;
  googleBusinessUrl: string | null;
  socialLinks: string[];
  customDomain: string | null;
  campaigns: Array<{ slug: string; title: string }>;
}

const API = process.env.API_INTERNAL_URL ?? 'http://localhost:4000';

async function applicationsOpen(slug: string): Promise<boolean> {
  const res = await fetch(`${API}/api/v1/public/sites/${encodeURIComponent(slug)}/application-form`, { next: { revalidate: 60 } }).catch(() => null);
  return res?.ok ? ((await res.json()) as { open: boolean }).open : false;
}

async function load(slug: string): Promise<PublicSite | null> {
  const res = await fetch(`${API}/api/v1/public/sites/${encodeURIComponent(slug)}`, { next: { revalidate: 60 } }).catch(() => null);
  if (!res?.ok) return null;
  return (await res.json()) as PublicSite;
}

const dmy = (iso: string) => iso.split('-').reverse().join('-');

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const site = await load((await params).slug);
  if (!site) return {};
  const title = `${site.school} – ${site.branch}`;
  const description = site.tagline ?? site.about?.slice(0, 160) ?? title;
  return { title: { absolute: title }, description, openGraph: { title, description, type: 'website', ...(site.gallery[0] ? { images: [site.gallery[0]] } : {}) }, alternates: { canonical: `/s/${site.slug}` } };
}

/** FR-WEB-01 public school website, server-rendered and cached for a minute (changes go live < 1 min). */
export default async function SchoolSite({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const [site, canApply, prefix] = await Promise.all([load(slug), applicationsOpen(slug), sitePrefix(slug)]);
  if (!site) notFound();
  const t = await getTranslations('site');
  const hi = (await getLocale()) === 'hi';
  const address = [site.address.line1, site.address.city, site.address.state, site.address.pincode].filter(Boolean).join(', ');
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'School',
    name: `${site.school} – ${site.branch}`,
    description: site.tagline ?? undefined,
    address: { '@type': 'PostalAddress', streetAddress: site.address.line1, addressLocality: site.address.city, addressRegion: site.address.state, postalCode: site.address.pincode, addressCountry: 'IN' },
    telephone: site.phone ?? undefined,
    email: site.email ?? undefined,
    url: siteBase(site.slug, site.customDomain),
    logo: site.logoUrl ?? undefined,
    image: site.gallery[0] ?? site.logoUrl ?? undefined,
    sameAs: [site.googleBusinessUrl, ...(site.socialLinks ?? [])].filter(Boolean),
  };
  const section = 'mx-auto max-w-5xl px-5 py-12';
  return (
    <div className="bg-white text-slate-800" style={{ ['--site' as string]: site.brandColor }}>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />
      <header style={{ background: site.brandColor }} className="text-white">
        <nav className="mx-auto flex max-w-5xl items-center justify-between px-5 py-4 text-sm">
          <span className="flex items-center gap-2 font-semibold">
            {/* eslint-disable-next-line @next/next/no-img-element -- signed URL from private storage */}
            {site.logoUrl ? <img src={site.logoUrl} alt="" className="size-8 rounded bg-white object-contain" /> : null}
            {site.school}
          </span>
          <span className="hidden gap-5 sm:flex">
            <a href="#about">{t('about')}</a>{site.academics ? <a href="#academics">{t('academics')}</a> : null}<a href="#admissions">{t('admissions')}</a>{site.gallery.length ? <a href="#gallery">{t('gallery')}</a> : null}<a href="#events">{t('events')}</a><a href="#contact">{t('contact')}</a>
          </span>
        </nav>
        <div className="mx-auto grid max-w-5xl gap-8 px-5 pb-14 pt-6 md:grid-cols-2 md:items-center">
          <div>
            <p className="text-sm uppercase tracking-widest opacity-80">{`${site.branch} · ${site.board}`}</p>
            <h1 className="mt-2 text-4xl font-bold leading-tight md:text-5xl">{site.school}</h1>
            {site.tagline ? <p className="mt-4 text-lg opacity-90">{site.tagline}</p> : null}
            <a href="#admissions" className="mt-6 inline-block rounded-lg bg-white px-5 py-3 font-semibold" style={{ color: site.brandColor }}>{t('applyNow')}</a>
          </div>
          <EnquiryForm
            slug={site.slug}
            color={site.brandColor}
            labels={{ title: t('form.title'), child: t('form.child'), cls: t('form.cls'), guardian: t('form.guardian'), mobile: t('form.mobile'), message: t('form.message'), visit: t('form.visit'), optIn: t('form.optIn'), send: t('form.send'), thanks: t('form.thanks'), error: t('form.error') }}
          />
        </div>
      </header>
      {site.about ? <section id="about" className={section}><h2 className="text-2xl font-bold">{t('about')}</h2><p className="mt-4 whitespace-pre-line leading-relaxed">{site.about}</p></section> : null}
      {site.principalMessage ? <section className="bg-slate-50"><div className={section}><h2 className="text-2xl font-bold">{t('principal')}</h2><blockquote className="mt-4 whitespace-pre-line border-l-4 pl-4 italic leading-relaxed" style={{ borderColor: site.brandColor }}>{site.principalMessage}</blockquote></div></section> : null}
      {site.facilities.length ? (
        <section className={section}>
          <h2 className="text-2xl font-bold">{t('facilities')}</h2>
          <ul className="mt-4 grid gap-3 sm:grid-cols-2 md:grid-cols-3">{site.facilities.map((f) => <li key={f} className="rounded-lg border border-slate-200 p-4 font-medium">{f}</li>)}</ul>
        </section>
      ) : null}
      {site.academics || site.resultsHighlights ? (
        <section id="academics" className={`${section} grid gap-8 md:grid-cols-2`}>
          {site.academics ? <div><h2 className="text-2xl font-bold">{t('academics')}</h2><p className="mt-4 whitespace-pre-line leading-relaxed">{site.academics}</p></div> : null}
          {site.resultsHighlights ? <div><h2 className="text-2xl font-bold">{t('results')}</h2><p className="mt-4 whitespace-pre-line leading-relaxed">{site.resultsHighlights}</p></div> : null}
        </section>
      ) : null}
      {site.gallery.length ? (
        <section id="gallery" className="bg-slate-50">
          <div className={section}>
            <h2 className="text-2xl font-bold">{t('gallery')}</h2>
            <ul className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-4">
              {/* eslint-disable-next-line @next/next/no-img-element -- signed URLs from private storage */}
              {site.gallery.map((src, i) => <li key={src}><img src={src} alt={t('photo', { n: i + 1 })} loading="lazy" decoding="async" className="aspect-[4/3] w-full rounded-lg object-cover" /></li>)}
            </ul>
          </div>
        </section>
      ) : null}
      <section id="admissions" className="bg-slate-50">
        <div className={`${section} grid gap-8 md:grid-cols-2`}>
          <div>
            <h2 className="text-2xl font-bold">{t('admissions')}</h2><p className="mt-4 whitespace-pre-line leading-relaxed">{site.admissionInfo ?? t('admissionsDefault')}</p>
            {site.campaigns?.length ? <ul className="mt-4 grid gap-1">{site.campaigns.map((c) => <li key={c.slug}><a href={`${prefix}/c/${c.slug}`} className="font-semibold underline" style={{ color: site.brandColor }}>{c.title}</a></li>)}</ul> : null}
            {canApply ? <a href={`${prefix}/apply`} className="mt-5 inline-block rounded-lg px-5 py-3 font-semibold text-white" style={{ background: site.brandColor }}>{t('applyOnline')}</a> : null}
          </div>
          {site.feeInfo ? <div><h2 className="text-2xl font-bold">{t('fees')}</h2><p className="mt-4 whitespace-pre-line leading-relaxed">{site.feeInfo}</p></div> : null}
        </div>
      </section>
      {site.events.length || site.holidays.length ? (
        <section id="events" className={section}>
          <h2 className="text-2xl font-bold">{t('events')}</h2>
          <ul className="mt-4 grid gap-2">
            {site.events.map((e) => <li key={`${e.title}${e.startsOn}`} className="flex justify-between rounded-lg border border-slate-200 p-3"><span>{e.title}</span><span className="font-mono text-sm">{e.startsOn === e.endsOn ? dmy(e.startsOn) : `${dmy(e.startsOn)} – ${dmy(e.endsOn)}`}</span></li>)}
            {site.holidays.map((h) => <li key={h.date} className="flex justify-between rounded-lg border border-slate-200 p-3 text-slate-600"><span>{h.name}</span><span className="font-mono text-sm">{dmy(h.date)}</span></li>)}
          </ul>
        </section>
      ) : null}
      {site.notices.length ? (
        <section id="notices" className={section}>
          <h2 className="text-2xl font-bold">{t('notices')}</h2>
          <ul className="mt-4 grid gap-3">
            {site.notices.map((n) => (
              <li key={`${n.title}${n.date}`} className="rounded-lg border border-slate-200 p-4">
                <p className="font-semibold">{(hi && n.titleHi) || n.title}</p>
                {n.date ? <p className="text-xs text-slate-500">{dmy(n.date)}</p> : null}
                <p className="mt-2 whitespace-pre-line text-sm leading-relaxed">{(hi && n.bodyHi) || n.body}</p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <footer id="contact" style={{ background: site.brandColor }} className="text-white">
        <div className={`${section} grid gap-3 md:grid-cols-2`}>
          <div>
            <h2 className="text-2xl font-bold">{t('contact')}</h2>
            {address ? <p className="mt-3">{address}</p> : null}
            {site.phone ? <p><a href={`tel:${site.phone}`} className="underline">{site.phone}</a></p> : null}
            {site.email ? <p><a href={`mailto:${site.email}`} className="underline">{site.email}</a></p> : null}
            {site.mapUrl ? <p className="mt-2"><a href={site.mapUrl} target="_blank" rel="noreferrer" className="underline">{t('map')}</a></p> : null}
            {site.googleBusinessUrl ? <p className="mt-2"><a href={site.googleBusinessUrl} target="_blank" rel="noreferrer" className="underline">{t('googleReviews')}</a></p> : null}
            {site.socialLinks?.length ? <p className="mt-2 flex flex-wrap gap-3">{site.socialLinks.map((u) => <a key={u} href={u} target="_blank" rel="noreferrer me" className="underline">{new URL(u).hostname.replace(/^www\./, '')}</a>)}</p> : null}
          </div>
          <div className="self-end text-sm md:text-right">
            {site.otherBranches.length ? <p className="mb-2">{t('otherBranches')} {site.otherBranches.map((b, i) => <span key={b.slug}>{i ? ' · ' : ''}<a href={prefix ? `/s/${b.slug}` : siteBase(b.slug, null)} className="underline">{b.name}</a></span>)}</p> : null}
            <p className="opacity-80">{t('poweredBy')}</p>
          </div>
        </div>
      </footer>
    </div>
  );
}
