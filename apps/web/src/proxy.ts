import { type NextRequest, NextResponse } from 'next/server';

/**
 * FR-WEB-01: school websites at `{slug}.{ROOT_DOMAIN}` or a verified custom domain are served
 * from /s/{slug}. Everything else (the app) passes through untouched.
 */
const ROOT = (process.env.ROOT_DOMAIN ?? '').toLowerCase();
const APP_HOSTS = new Set((process.env.APP_HOSTS ?? 'localhost,127.0.0.1').split(',').map((h) => h.trim().toLowerCase()));
const API = process.env.API_INTERNAL_URL ?? 'http://localhost:4000';
const domainCache = new Map<string, { slug: string | null; at: number }>();

async function slugForCustomDomain(host: string): Promise<string | null> {
  const hit = domainCache.get(host);
  if (hit && Date.now() - hit.at < 5 * 60_000) return hit.slug;
  const res = await fetch(`${API}/api/v1/public/domains/${encodeURIComponent(host)}`).catch(() => null);
  const slug = res?.ok ? ((await res.json()) as { slug: string }).slug : null;
  domainCache.set(host, { slug, at: Date.now() });
  return slug;
}

export async function proxy(request: NextRequest) {
  const host = (request.headers.get('host') ?? '').split(':')[0]!.toLowerCase();
  if (APP_HOSTS.has(host) || (ROOT && (host === ROOT || host === `app.${ROOT}` || host === `www.${ROOT}`))) return NextResponse.next();
  let slug: string | null = null;
  if (ROOT && host.endsWith(`.${ROOT}`)) slug = host.slice(0, -(ROOT.length + 1));
  else if (host) slug = await slugForCustomDomain(host);
  if (!slug || !/^[a-z0-9-]+$/.test(slug)) return NextResponse.next();
  const url = request.nextUrl.clone();
  url.pathname = `/s/${slug}${request.nextUrl.pathname === '/' ? '' : request.nextUrl.pathname}`;
  return NextResponse.rewrite(url);
}

export const config = {
  matcher: [{ source: '/((?!api|_next/static|_next/image|favicon.ico|icon.svg|sw.js|offline.html|manifest.webmanifest).*)' }],
};
