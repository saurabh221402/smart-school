import { DEFAULT_LOCALE, isLocale, LOCALES, type Locale } from '@smartschool/i18n';
import { cookies, headers } from 'next/headers';
import { getRequestConfig } from 'next-intl/server';

export const LOCALE_COOKIE = 'ss_locale';

/** Locale per user (FR-I18N-02): cookie set from the user's preference, else Accept-Language. */
export default getRequestConfig(async () => {
  const fromCookie = (await cookies()).get(LOCALE_COOKIE)?.value;
  let locale: Locale = DEFAULT_LOCALE;
  if (isLocale(fromCookie)) locale = fromCookie;
  else {
    const preferred = ((await headers()).get('accept-language') ?? '').toLowerCase().split(',').map((x) => x.trim().slice(0, 2));
    locale = preferred.map((c) => LOCALES.find((l) => l === c)).find((l) => !!l) ?? DEFAULT_LOCALE;
  }
  const messages = (await import(`@smartschool/i18n/messages/${locale}.json`)).default;
  return { locale, messages, timeZone: 'Asia/Kolkata' };
});
