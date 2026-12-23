'use client';

import { Button, Card, CardBody, EmptyState, PageHeader, Textarea, toast } from '@smartschool/ui';
import { Send, Sparkles, Table2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { type FormEvent, useState } from 'react';
import { useErrorMessage } from '@/components/query-state';
import { api } from '@/lib/api';

interface ToolTable { title: string; filters: string; columns: string[]; rows: Array<Array<string | number | null>>; truncated?: boolean }
interface Answer { answer: string | null; outcome: 'ok' | 'unknown' | 'refused'; tables: ToolTable[]; toolsUsed: Array<{ name: string; filters: string }> }
interface Turn { question: string; result: Answer }

const SUGGESTIONS = ['feesPending', 'collectedMonth', 'attendanceToday', 'defaulters', 'chronic', 'students', 'risk'] as const;

/** FR-AI-01: ask about the school in English or Hindi; answers come only from the reports you can open. */
export default function AskPage() {
  const t = useTranslations();
  const errorMessage = useErrorMessage();
  const [question, setQuestion] = useState('');
  const [turns, setTurns] = useState<Turn[]>([]);
  const [busy, setBusy] = useState(false);
  const ask = async (q: string, e?: FormEvent) => {
    e?.preventDefault();
    const text = q.trim();
    if (text.length < 3 || busy) return;
    setBusy(true);
    try {
      const history = turns.slice(-6).map((x) => ({ question: x.question, answer: x.result.answer ?? '' }));
      const result = await api<Answer>('/ai/ask', { method: 'POST', body: { question: text, history } });
      setTurns((all) => [...all, { question: text, result }]);
      setQuestion('');
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <PageHeader title={t('ask.title')} description={t('ask.description')} />
      <div className="grid gap-4 pb-28">
        {turns.length === 0 ? (
          <EmptyState icon={<Sparkles />} title={t('ask.emptyTitle')} body={t('ask.emptyBody')}
            action={<div className="mt-2 flex flex-wrap justify-center gap-2">{SUGGESTIONS.map((k) => <Button key={k} size="sm" variant="secondary" onClick={() => void ask(t(`ask.suggest.${k}`))}>{t(`ask.suggest.${k}`)}</Button>)}</div>} />
        ) : null}
        {turns.map((turn, i) => (
          <div key={i} className="grid gap-2">
            <p className="ml-auto max-w-[85%] rounded-2xl rounded-br-sm bg-brand px-4 py-2 text-sm text-brand-foreground">{turn.question}</p>
            <Card className="max-w-full">
              <CardBody className="grid gap-3 pt-4 text-sm">
                <p className="whitespace-pre-line">{turn.result.answer ?? t('ask.noAnswer')}</p>
                {turn.result.tables.map((tb, j) => (
                  <div key={j} className="grid gap-1">
                    <p className="flex items-center gap-1 text-xs font-medium text-muted"><Table2 className="size-3" />{`${tb.title} · ${tb.filters}`}</p>
                    <div className="overflow-x-auto rounded-md border border-border">
                      <table className="w-full min-w-[420px] text-xs">
                        <thead className="bg-surface-2 text-left"><tr>{tb.columns.map((c) => <th key={c} className="px-2 py-1.5 font-medium">{c}</th>)}</tr></thead>
                        <tbody className="divide-y divide-border">
                          {tb.rows.map((r, k) => <tr key={k}>{r.map((v, m) => <td key={m} className={`px-2 py-1.5 ${typeof v === 'number' ? 'text-right tabular-nums' : ''}`}>{v === null ? '–' : typeof v === 'number' ? v.toLocaleString('en-IN') : v}</td>)}</tr>)}
                        </tbody>
                      </table>
                    </div>
                    {tb.truncated ? <p className="text-xs text-muted">{t('ask.truncated')}</p> : null}
                  </div>
                ))}
                {turn.result.toolsUsed.length ? <p className="text-xs text-muted">{t('ask.basedOn', { reports: turn.result.toolsUsed.map((u) => `${t(`ask.tools.${u.name as 'fee_outstanding'}`)} (${u.filters})`).join('; ') })}</p> : <p className="text-xs text-muted">{t('ask.noData')}</p>}
              </CardBody>
            </Card>
          </div>
        ))}
      </div>
      <form onSubmit={(e) => void ask(question, e)} className="sticky bottom-20 flex items-end gap-2 rounded-lg border border-border bg-surface p-3 pr-20 shadow-sm md:bottom-4">
        <Textarea aria-label={t('ask.placeholder')} placeholder={t('ask.placeholder')} value={question} onChange={(e) => setQuestion(e.target.value)} rows={2} maxLength={500}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void ask(question); } }} className="flex-1" />
        <Button type="submit" loading={busy} disabled={question.trim().length < 3} aria-label={t('ask.send')}><Send /></Button>
      </form>
      <p className="mt-2 text-center text-xs text-muted">{t('ask.disclaimer')}</p>
    </>
  );
}
