import type en from '@smartschool/i18n/messages/en.json';

declare module 'next-intl' {
  interface AppConfig {
    Locale: 'en' | 'hi';
    Messages: typeof en;
  }
}
