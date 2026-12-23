'use client';

import { Button, Textarea } from '@smartschool/ui';
import { Sparkles } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { useErrorMessage } from '@/components/query-state';
import { api } from '@/lib/api';

/** R4 AI drafting: a short brief becomes an editable title and body. Nothing is sent until the person presses Send. */
export function AiNoticeDraft({ onDraft }: { onDraft: (d: { title: string; body: string }) => void }) {
  const t = useTranslations();
  const locale = useLocale();
  const errorMessage = useErrorMessage();
  const [open, setOpen] = useState(false);
  const [brief, setBrief] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  if (!open) return <div><Button type="button" size="sm" variant="secondary" onClick={() => setOpen(true)}><Sparkles />{t('aiNotice.open')}</Button></div>;
  const run = async () => {
    setBusy(true);
    setMsg(null);
    try {
      onDraft(await api<{ title: string; body: string }>('/ai/notice-draft', { method: 'POST', body: { brief, language: locale } }));
      setMsg({ ok: true, text: t('aiNotice.review') });
    } catch (e) {
      setMsg({ ok: false, text: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="grid gap-2 rounded-lg border border-dashed border-border p-3">
      <Textarea aria-label={t('aiNotice.brief')} placeholder={t('aiNotice.placeholder')} value={brief} onChange={(e) => setBrief(e.target.value)} rows={2} maxLength={500} />
      <div className="flex items-center gap-2">
        <Button type="button" size="sm" onClick={() => void run()} loading={busy} disabled={brief.trim().length < 5}><Sparkles />{t('aiNotice.draft')}</Button>
        {msg ? <p className={`text-xs ${msg.ok ? 'text-muted' : 'text-danger'}`}>{msg.text}</p> : null}
      </div>
    </div>
  );
}
