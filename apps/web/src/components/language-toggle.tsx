'use client';

import { Languages } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useSession } from '@/lib/session';

/** One-tap English ⇄ Hindi switch (FR-I18N-02). */
export function LanguageToggle() {
  const t = useTranslations();
  const locale = useLocale();
  const { setLanguage } = useSession();
  const next = locale === 'en' ? 'hi' : 'en';
  return (
    <button
      type="button"
      onClick={() => void setLanguage(next)}
      className="inline-flex h-9 items-center gap-1.5 rounded-md px-2.5 text-sm text-muted hover:bg-surface-2 hover:text-foreground"
      aria-label={t('common.language')}
    >
      <Languages className="size-4" />
      <span className="sm:hidden">{t(`languagesShort.${next}`)}</span>
      <span className="hidden sm:inline">{t(`languages.${next}`)}</span>
    </button>
  );
}
