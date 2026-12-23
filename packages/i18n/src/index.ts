import { LANGUAGE_INFO, LOCALES, type Locale, MESSAGE_FILES } from './locales.generated';

/** FR-I18N-05: languages come from messages/languages.json via `pnpm i18n:sync` (no code changes). */
export { LANGUAGE_INFO, LOCALES, type Locale };
export const DEFAULT_LOCALE: Locale = 'en';

export type Messages = typeof MESSAGE_FILES.en;
export const messages = MESSAGE_FILES as unknown as Record<Locale, Messages>;

export function isLocale(v: unknown): v is Locale {
  return typeof v === 'string' && (LOCALES as readonly string[]).includes(v);
}

/**
 * Server-side translate for worker/API (message templates, PDFs). Falls back to English,
 * then to the key itself (FR-I18N-04 fallback rule). `{name}` placeholders are interpolated.
 */
export function t(locale: Locale, key: string, vars: Record<string, string | number> = {}): string {
  const lookup = (m: unknown): string | undefined => {
    let cur: unknown = m;
    for (const part of key.split('.')) {
      if (cur && typeof cur === 'object' && part in cur) cur = (cur as Record<string, unknown>)[part];
      else return undefined;
    }
    return typeof cur === 'string' ? cur : undefined;
  };
  const template = lookup(messages[locale]) ?? lookup(messages.en) ?? key;
  return template.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? `{${k}}`));
}

/** Indian number grouping (lakh/crore) for money in paise (FR-I18N-03). */
export function formatINR(paise: number | bigint, locale: Locale = 'en'): string {
  const rupees = Number(paise) / 100;
  return new Intl.NumberFormat(LANGUAGE_INFO[locale]?.intl ?? 'en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: Number.isInteger(rupees) ? 0 : 2,
  }).format(rupees);
}

/** DD-MM-YYYY (PRD 10.5). */
export function formatDate(d: Date | string): string {
  const date = typeof d === 'string' ? new Date(d) : d;
  const dd = String(date.getUTCDate()).padStart(2, '0');
  const mm = String(date.getUTCMonth() + 1).padStart(2, '0');
  return `${dd}-${mm}-${date.getUTCFullYear()}`;
}
