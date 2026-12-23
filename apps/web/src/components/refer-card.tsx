'use client';

import { Button, Card, CardBody, CardHeader, toast } from '@smartschool/ui';
import { Copy, Share2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useScopedQuery } from '@/lib/query';

interface Referral { code: string; link: string | null; referred: number; admitted: number }

/** FR-WEB-03: a parent shares the school with their own referral link; enquiries are credited to them. */
export function ReferCard() {
  const t = useTranslations();
  const q = useScopedQuery<Referral>(['my-referral'], '/me/referral', { retry: false });
  const r = q.data;
  if (!r?.link) return null;
  const text = t('refer.shareText', { link: r.link });
  const copy = async () => {
    await navigator.clipboard.writeText(r.link!);
    toast.success(t('refer.copied'));
  };
  return (
    <Card>
      <CardHeader title={t('refer.title')} description={t('refer.help')} />
      <CardBody className="grid gap-3">
        <p className="rounded-md bg-surface-2 p-3 font-mono text-sm">{r.code}</p>
        <div className="flex flex-wrap gap-2">
          <Button asChild><a href={`https://wa.me/?text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer"><Share2 />{t('refer.whatsapp')}</a></Button>
          <Button variant="secondary" onClick={() => void copy()}><Copy />{t('refer.copy')}</Button>
        </div>
        {r.referred ? <p className="text-sm text-muted">{t('refer.stats', { referred: r.referred, admitted: r.admitted })}</p> : null}
      </CardBody>
    </Card>
  );
}
