import { useTranslations } from 'next-intl';

export function BrandMark({ compact = false }: { compact?: boolean }) {
  const t = useTranslations('app');
  return (
    <span className="flex items-center gap-2 font-semibold tracking-tight">
      <span aria-hidden className="grid size-8 place-items-center rounded-lg bg-brand text-brand-foreground">
        <svg viewBox="0 0 64 64" className="size-5" fill="currentColor"><path d="M32 14 10 25l22 11 18-9v13h4V25L32 14Zm-12 18v9c0 4 5.4 8 12 8s12-4 12-8v-9l-12 6-12-6Z" /></svg>
      </span>
      {compact ? null : <span>{t('name')}</span>}
    </span>
  );
}
