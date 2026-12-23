'use client';

import { Languages } from 'lucide-react';
import { LANGUAGE_INFO, LOCALES } from '@smartschool/i18n';
import { useLocale, useTranslations } from 'next-intl';
import { useSession } from '@/lib/session';

/** One-tap language switch (FR-I18N-02); cycles through the languages in messages/languages.json (FR-I18N-05). */
export function LanguageToggle() {
  const t = useTranslations();
  const locale = useLocale();
  const { setLanguage } = useSession();
  const next = LOCALES[(Math.max(0, LOCALES.indexOf(locale)) + 1) % LOCALES.length]!;
  return (
    <button
      type="button"
      onClick={() => void setLanguage(next)}
      className="inline-flex h-9 items-center gap-1.5 rounded-md px-2.5 text-sm text-muted hover:bg-surface-2 hover:text-foreground"
      aria-label={t('common.language')}
    >
      <Languages className="size-4" />
      <span className="sm:hidden">{next.toUpperCase()}</span>
      <span className="hidden sm:inline">{LANGUAGE_INFO[next].native}</span>
    </button>
  );
}
