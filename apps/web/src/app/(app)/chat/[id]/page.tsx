'use client';

import { Button, Card, PageHeader, Skeleton, Textarea, toast } from '@smartschool/ui';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Send } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { type FormEvent, useState } from 'react';
import { QueryState, useErrorMessage } from '@/components/query-state';
import { api } from '@/lib/api';
import { useScopedQuery } from '@/lib/query';

interface Thread { id: string; student: string; teacher: string; guardian: string; hours: { start: string; end: string }; chatEnabled: boolean; messages: Array<{ id: string; body: string; mine: boolean; createdAt: string; readAt: string | null }> }

export default function ThreadPage() {
  const t = useTranslations();
  const qc = useQueryClient();
  const errorMessage = useErrorMessage();
  const { id } = useParams<{ id: string }>();
  const q = useScopedQuery<Thread>(['chat', id], `/chat/${id}`, { refetchInterval: 15_000 });
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const send = async (e: FormEvent) => {
    e.preventDefault();
    if (!body.trim()) return;
    setBusy(true);
    try {
      await api(`/chat/${id}/messages`, { method: 'POST', body: { body } });
      setBody('');
      await qc.invalidateQueries({ queryKey: ['chat', id] });
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  const d = q.data;
  return (
    <>
      <Button asChild variant="ghost" size="sm" className="mb-2"><Link href="/chat"><ArrowLeft />{t('chat.title')}</Link></Button>
      <QueryState isLoading={q.isLoading} error={q.error} skeleton={<Skeleton className="h-96" />}>
        {d ? (
          <>
            <PageHeader title={`${d.teacher} · ${d.guardian}`} description={`${t('chat.about', { student: d.student })} · ${t('chat.hours', d.hours)}`} />
            <Card className="mb-3 grid max-h-[60dvh] gap-2 overflow-y-auto p-4" aria-live="polite">
              {d.messages.map((m) => (
                <div key={m.id} className={`max-w-[80%] rounded-lg px-3 py-2 text-sm ${m.mine ? 'justify-self-end bg-brand text-brand-foreground' : 'justify-self-start bg-surface-2'}`}>
                  <p className="whitespace-pre-line">{m.body}</p>
                  <p className={`mt-1 text-[10px] ${m.mine ? 'opacity-80' : 'text-muted'}`}>{new Date(m.createdAt).toLocaleString('en-IN', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Kolkata' })}{m.mine && m.readAt ? ` · ${t('chat.read')}` : ''}</p>
                </div>
              ))}
              {d.messages.length === 0 ? <p className="text-sm text-muted">{t('chat.startHint')}</p> : null}
            </Card>
            <form onSubmit={(e) => void send(e)} className="flex items-end gap-2">
              <Textarea value={body} onChange={(e) => setBody(e.target.value)} rows={2} maxLength={1000} aria-label={t('chat.message')} className="min-h-12 flex-1" />
              <Button type="submit" loading={busy} disabled={!body.trim()} aria-label={t('chat.send')}><Send /></Button>
            </form>
          </>
        ) : null}
      </QueryState>
    </>
  );
}
