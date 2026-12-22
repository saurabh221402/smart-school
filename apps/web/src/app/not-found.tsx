import { Button } from '@smartschool/ui';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';

export default async function NotFound() {
  const t = await getTranslations();
  return (
    <main className="grid min-h-dvh place-items-center p-6 text-center">
      <div className="grid gap-3">
        <p className="text-5xl font-semibold text-brand">404</p>
        <p className="text-lg font-medium">{t('errors.NOT_FOUND')}</p>
        <Button asChild variant="secondary">
          <Link href="/home">{t('nav.home')}</Link>
        </Button>
      </div>
    </main>
  );
}
