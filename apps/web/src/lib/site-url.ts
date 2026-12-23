/**
 * FR-WEB-04 canonical address of a school site: its verified custom domain, else `{slug}.ROOT_DOMAIN`,
 * else the app's /s/{slug} path (development and pilots).
 */
export function siteBase(slug: string, customDomain?: string | null): string {
  if (customDomain) return `https://${customDomain}`;
  const root = process.env.ROOT_DOMAIN;
  if (root) return `https://${slug}.${root}`;
  return `${process.env.WEB_ORIGIN ?? 'http://localhost:3000'}/s/${slug}`;
}

const APP_HOSTS = new Set((process.env.APP_HOSTS ?? 'localhost,127.0.0.1').split(',').map((h) => h.trim().toLowerCase()));

/**
 * Path prefix for links inside a school site: `/s/{slug}` when viewed on the app's own host,
 * nothing on the school's subdomain or custom domain (the proxy adds it back).
 */
export async function sitePrefix(slug: string): Promise<string> {
  const { headers } = await import('next/headers');
  const host = ((await headers()).get('host') ?? '').split(':')[0]!.toLowerCase();
  const root = (process.env.ROOT_DOMAIN ?? '').toLowerCase();
  const onApp = APP_HOSTS.has(host) || (root && (host === root || host === `app.${root}` || host === `www.${root}`));
  return onApp ? `/s/${slug}` : '';
}
