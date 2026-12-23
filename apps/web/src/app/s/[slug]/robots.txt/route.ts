import { siteBase } from '@/lib/site-url';

const API = process.env.API_INTERNAL_URL ?? 'http://localhost:4000';

/** FR-WEB-04 robots for a school site: everything public is crawlable; points to the sitemap. */
export async function GET(_req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const res = await fetch(`${API}/api/v1/public/sites/${encodeURIComponent(slug)}`, { next: { revalidate: 300 } }).catch(() => null);
  if (!res?.ok) return new Response('User-agent: *\nDisallow: /\n', { headers: { 'content-type': 'text/plain' } });
  const site = (await res.json()) as { slug: string; customDomain: string | null };
  const base = siteBase(site.slug, site.customDomain);
  return new Response(`User-agent: *\nAllow: /\nSitemap: ${base}/sitemap.xml\n`, { headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=3600' } });
}
