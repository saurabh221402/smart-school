import { siteBase } from '@/lib/site-url';

const API = process.env.API_INTERNAL_URL ?? 'http://localhost:4000';

/** FR-WEB-04 sitemap for one school site (home, application form, live campaigns). */
export async function GET(_req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const res = await fetch(`${API}/api/v1/public/sites/${encodeURIComponent(slug)}`, { next: { revalidate: 300 } }).catch(() => null);
  if (!res?.ok) return new Response('Not found', { status: 404 });
  const site = (await res.json()) as { slug: string; customDomain: string | null; updatedAt?: string; campaigns?: Array<{ slug: string }> };
  const base = siteBase(site.slug, site.customDomain);
  const lastmod = site.updatedAt ? site.updatedAt.slice(0, 10) : undefined;
  const urls = [base, `${base}/apply`, ...(site.campaigns ?? []).map((c) => `${base}/c/${c.slug}`)];
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((u) => `  <url><loc>${u}</loc>${lastmod ? `<lastmod>${lastmod}</lastmod>` : ''}</url>`).join('\n')}\n</urlset>\n`;
  return new Response(xml, { headers: { 'content-type': 'application/xml; charset=utf-8', 'cache-control': 'public, max-age=300' } });
}
