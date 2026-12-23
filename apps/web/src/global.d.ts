import type { Locale as AppLocale } from '@smartschool/i18n';
import type en from '@smartschool/i18n/messages/en.json';

declare module 'next-intl' {
  interface AppConfig {
    Locale: AppLocale;
    Messages: typeof en;
  }
}
