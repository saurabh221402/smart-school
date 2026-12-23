'use client';

import { Badge, Button, Card, CardBody, CardHeader } from '@smartschool/ui';
import { Sparkles } from 'lucide-react';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { useErrorMessage } from '@/components/query-state';
import { api } from '@/lib/api';

type Insight = { headline: string; detail: string; tone: 'good' | 'watch' | 'act'; area: 'attendance' | 'fees' | 'admissions' | 'results' };
const AREA_HREF = { attendance: '/attendance', fees: '/fees/reports', admissions: '/admissions', results: '/results' } as const;
const TONE = { good: 'good', watch: 'warn', act: 'bad' } as const;

/** R4 AI analytics: plain-language observations from the analytics numbers, generated when asked. */
export function AiInsights() {
  const t = useTranslations();
  const locale = useLocale();
  const errorMessage = useErrorMessage();
  const [items, setItems] = useState<Insight[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      setItems((await api<{ insights: Insight[] }>('/ai/insights', { method: 'POST', body: { language: locale } })).insights);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card>
      <CardHeader
        title={t('aiInsights.title')}
        description={t('aiInsights.help')}
        action={<Button size="sm" variant="secondary" onClick={() => void run()} loading={busy}><Sparkles />{items ? t('aiInsights.refresh') : t('aiInsights.run')}</Button>}
      />
      {error || items ? (
        <CardBody>
          {error ? <p className="text-sm text-danger">{error}</p> : null}
          {items && !items.length ? <p className="text-sm text-muted">{t('aiInsights.none')}</p> : null}
          <ul className="grid gap-3">
            {items?.map((i, n) => (
              <li key={n} className="flex items-start gap-3">
                <Badge tone={TONE[i.tone]}>{t(`aiInsights.tone.${i.tone}`)}</Badge>
                <div className="min-w-0">
                  <Link href={AREA_HREF[i.area]} className="font-medium hover:underline">{i.headline}</Link>
                  <p className="text-sm text-muted">{i.detail}</p>
                </div>
              </li>
            ))}
          </ul>
          {items?.length ? <p className="mt-3 text-xs text-muted">{t('ask.disclaimer')}</p> : null}
        </CardBody>
      ) : null}
    </Card>
  );
}
