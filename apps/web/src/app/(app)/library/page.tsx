'use client';

import { Badge, Button, Card, CardBody, CardHeader, Dialog, EmptyState, Field, Input, PageHeader, Select, Skeleton, StatTile, toast } from '@smartschool/ui';
import { useQueryClient } from '@tanstack/react-query';
import { BookOpen, Plus, ScanLine, Search, Undo2, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { type FormEvent, useRef, useState } from 'react';
import { QueryState, useErrorMessage } from '@/components/query-state';
import { api } from '@/lib/api';
import { inr } from '@/lib/fees';
import { ddmmyyyy } from '@/lib/people-types';
import { useAction, useScopedQuery } from '@/lib/query';

type Tab = 'desk' | 'catalogue' | 'loans';
interface Summary { titles: number; copies: number; issued: number; overdue: number }
interface BookRow { id: string; title: string; authors: string[]; isbn: string | null; publisher: string | null; year: number | null; subject: string | null; rack: string | null; copies: Array<{ id: string; accessionNo: string; status: string }>; available: number }
interface Card_ { kind: 'student' | 'staff'; id: string; name: string; code: string; limit: number; loans: Array<{ id: string; accessionNo: string; title: string; dueOn: string; overdue: boolean }> }
interface LoanRow { id: string; title: string; accessionNo: string; borrower: string; borrowerCode: string; kind: string; issuedOn: string; dueOn: string; returnedOn: string | null; overdueDays: number; fine: number; fineStatus: string; lost: boolean }

/** FR-LIB-01 library: scanner-friendly desk (issue in two scans), catalogue with ISBN lookup, loans and fines. */
export default function LibraryPage() {
  const t = useTranslations();
  const [tab, setTab] = useState<Tab>('desk');
  const summary = useScopedQuery<Summary>(['library-summary'], '/library/summary');
  return (
    <>
      <PageHeader title={t('library.title')} description={t('library.description')} />
      {summary.data ? (
        <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <StatTile label={t('library.stats.titles')} value={String(summary.data.titles)} />
          <StatTile label={t('library.stats.copies')} value={String(summary.data.copies)} />
          <StatTile label={t('library.stats.issued')} value={String(summary.data.issued)} />
          <StatTile label={t('library.stats.overdue')} value={String(summary.data.overdue)} tone={summary.data.overdue ? 'warn' : 'neutral'} />
        </div>
      ) : null}
      <div role="tablist" className="mb-4 flex gap-1 overflow-x-auto rounded-lg bg-surface-2 p-1 text-sm">
        {(['desk', 'catalogue', 'loans'] as const).map((k) => <button key={k} role="tab" type="button" aria-selected={tab === k} onClick={() => setTab(k)} className={`flex-1 whitespace-nowrap rounded-md px-3 py-2 ${tab === k ? 'bg-surface font-medium shadow-sm' : 'text-muted'}`}>{t(`library.tabs.${k}`)}</button>)}
      </div>
      {tab === 'desk' ? <Desk /> : tab === 'catalogue' ? <Catalogue /> : <Loans />}
    </>
  );
}

// ───────────── desk ─────────────

function Desk() {
  const t = useTranslations();
  const qc = useQueryClient();
  const errorMessage = useErrorMessage();
  const [mode, setMode] = useState<'issue' | 'return'>('issue');
  const [code, setCode] = useState('');
  const [card, setCard] = useState<Card_ | null>(null);
  const [copy, setCopy] = useState('');
  const [busy, setBusy] = useState(false);
  const [log, setLog] = useState<string[]>([]);
  const bookRef = useRef<HTMLInputElement>(null);
  const codeRef = useRef<HTMLInputElement>(null);
  const refresh = () => { void qc.invalidateQueries({ queryKey: ['library-summary'] }); void qc.invalidateQueries({ queryKey: ['library-loans'] }); };

  const findBorrower = async (e: FormEvent) => {
    e.preventDefault();
    if (!code.trim()) return;
    try {
      setCard(await api<Card_>(`/library/borrower?code=${encodeURIComponent(code.trim())}`));
    } catch (err) {
      setCard(null);
      toast.error(errorMessage(err));
    }
  };
  const issue = async (e: FormEvent) => {
    e.preventDefault();
    if (!card || !copy.trim() || busy) return;
    setBusy(true);
    try {
      const r = await api<{ title: string; accessionNo: string; dueOn: string }>('/library/issue', { method: 'POST', body: { borrower: card.code, accessionNo: copy.trim() } });
      setLog((l) => [t('library.issuedLine', { title: r.title, name: card.name, due: ddmmyyyy(r.dueOn) }), ...l].slice(0, 8));
      setCard({ ...card, loans: [...card.loans, { id: r.accessionNo, accessionNo: r.accessionNo, title: r.title, dueOn: r.dueOn, overdue: false }] });
      refresh();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setCopy('');
      setBusy(false);
      bookRef.current?.focus();
    }
  };
  const giveBack = async (e: FormEvent) => {
    e.preventDefault();
    if (!copy.trim() || busy) return;
    setBusy(true);
    try {
      const r = await api<{ title: string; borrower: string; daysLate: number; fine: number; invoiceNumber: string | null }>('/library/return', { method: 'POST', body: { accessionNo: copy.trim() } });
      const line = r.fine > 0 ? t('library.returnedLate', { title: r.title, name: r.borrower, days: r.daysLate, fine: inr(r.fine) }) : t('library.returnedLine', { title: r.title, name: r.borrower });
      setLog((l) => [line, ...l].slice(0, 8));
      if (r.fine > 0) toast.warning(line);
      refresh();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setCopy('');
      setBusy(false);
      bookRef.current?.focus();
    }
  };
  const reset = () => { setCard(null); setCode(''); setTimeout(() => codeRef.current?.focus(), 0); };

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_20rem]">
      <Card>
        <CardBody className="grid gap-4 pt-4">
          <div className="flex gap-2">
            <Button variant={mode === 'issue' ? 'primary' : 'secondary'} onClick={() => { setMode('issue'); reset(); }}><ScanLine />{t('library.issue')}</Button>
            <Button variant={mode === 'return' ? 'primary' : 'secondary'} onClick={() => { setMode('return'); setTimeout(() => bookRef.current?.focus(), 0); }}><Undo2 />{t('library.return')}</Button>
          </div>
          <p className="text-sm text-muted">{mode === 'issue' ? t('library.issueHelp') : t('library.returnHelp')}</p>
          {mode === 'issue' ? (
            <>
              {!card ? (
                <form onSubmit={(e) => void findBorrower(e)} className="flex items-end gap-2">
                  <Field label={t('library.borrower')} className="flex-1"><Input ref={codeRef} value={code} onChange={(e) => setCode(e.target.value)} autoFocus autoComplete="off" placeholder={t('library.borrowerPlaceholder')} /></Field>
                  <Button type="submit"><Search />{t('library.find')}</Button>
                </form>
              ) : (
                <div className="grid gap-3 rounded-md border border-border p-3">
                  <div className="flex items-start gap-2">
                    <div className="flex-1">
                      <p className="font-semibold">{card.name}</p>
                      <p className="text-xs text-muted">{`${card.code} · ${t(`library.kind.${card.kind}`)} · ${t('library.holding', { count: card.loans.length, limit: card.limit })}`}</p>
                    </div>
                    <Button size="sm" variant="ghost" onClick={reset} aria-label={t('library.nextBorrower')}><X /></Button>
                  </div>
                  {card.loans.length ? (
                    <ul className="grid gap-1 text-sm">
                      {card.loans.map((l) => <li key={l.id} className="flex gap-2"><span className="flex-1">{`${l.title} · ${l.accessionNo}`}</span><Badge tone={l.overdue ? 'bad' : undefined}>{t('library.dueOn', { date: ddmmyyyy(l.dueOn) })}</Badge></li>)}
                    </ul>
                  ) : null}
                  <form onSubmit={(e) => void issue(e)} className="flex items-end gap-2">
                    <Field label={t('library.bookBarcode')} className="flex-1"><Input ref={bookRef} value={copy} onChange={(e) => setCopy(e.target.value)} autoFocus autoComplete="off" /></Field>
                    <Button type="submit" loading={busy}>{t('library.issue')}</Button>
                  </form>
                </div>
              )}
            </>
          ) : (
            <form onSubmit={(e) => void giveBack(e)} className="flex items-end gap-2">
              <Field label={t('library.bookBarcode')} className="flex-1"><Input ref={bookRef} value={copy} onChange={(e) => setCopy(e.target.value)} autoFocus autoComplete="off" /></Field>
              <Button type="submit" loading={busy}>{t('library.return')}</Button>
            </form>
          )}
        </CardBody>
      </Card>
      <Card>
        <CardHeader title={t('library.recent')} />
        <CardBody>
          {log.length ? <ul className="grid gap-2 text-sm">{log.map((l, i) => <li key={i}>{l}</li>)}</ul> : <p className="text-sm text-muted">{t('library.nothingYet')}</p>}
        </CardBody>
      </Card>
    </div>
  );
}

// ───────────── catalogue ─────────────

function Catalogue() {
  const t = useTranslations();
  const [q, setQ] = useState('');
  const books = useScopedQuery<BookRow[]>(['library-books', q], `/library/books${q.trim().length >= 2 ? `?q=${encodeURIComponent(q.trim())}` : ''}`);
  const [adding, setAdding] = useState(false);
  const [copiesFor, setCopiesFor] = useState<BookRow | null>(null);
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-end gap-2">
        <Field label={t('common.search')} className="min-w-56 flex-1"><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('library.searchPlaceholder')} /></Field>
        <Button onClick={() => setAdding(true)}><Plus />{t('library.addBook')}</Button>
      </div>
      <QueryState isLoading={books.isLoading} error={books.error} skeleton={<Skeleton className="h-48" />}>
        {books.data?.length === 0 ? <EmptyState icon={<BookOpen />} title={t('library.noBooks')} /> : null}
        <ul className="grid gap-2">
          {books.data?.map((b) => (
            <li key={b.id}>
              <Card className="flex flex-wrap items-start gap-3 p-4">
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{b.title}</p>
                  <p className="text-xs text-muted">{[b.authors.join(', '), b.publisher, b.year, b.isbn, b.rack ? t('library.rackLine', { rack: b.rack }) : null].filter(Boolean).join(' · ')}</p>
                  <p className="mt-1 flex flex-wrap gap-1">{b.copies.map((c) => <Badge key={c.id} tone={c.status === 'available' ? 'good' : 'warn'}>{c.accessionNo}</Badge>)}</p>
                </div>
                <Badge tone={b.available ? 'good' : 'warn'}>{t('library.availableOf', { available: b.available, total: b.copies.length })}</Badge>
                <Button size="sm" variant="ghost" onClick={() => setCopiesFor(b)}><Plus />{t('library.addCopies')}</Button>
              </Card>
            </li>
          ))}
        </ul>
      </QueryState>
      {adding ? <BookDialog onClose={() => setAdding(false)} /> : null}
      {copiesFor ? <CopiesDialog book={copiesFor} onClose={() => setCopiesFor(null)} /> : null}
    </div>
  );
}

const splitCodes = (s: string) => s.split(/[\s,]+/).map((x) => x.trim()).filter(Boolean);

function BookDialog({ onClose }: { onClose: () => void }) {
  const t = useTranslations();
  const errorMessage = useErrorMessage();
  const [f, setF] = useState({ isbn: '', title: '', authors: '', publisher: '', year: '', subject: '', rack: '', copies: '' });
  const [looking, setLooking] = useState(false);
  const lookup = async () => {
    setLooking(true);
    try {
      const r = await api<{ isbn: string; found: boolean; title?: string; authors?: string[]; publisher?: string | null; year?: number | null }>(`/library/isbn/${encodeURIComponent(f.isbn.trim())}`);
      if (!r.found) toast.info(t('library.notFound'));
      else setF({ ...f, isbn: r.isbn, title: r.title ?? f.title, authors: (r.authors ?? []).join(', '), publisher: r.publisher ?? '', year: r.year ? String(r.year) : '' });
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setLooking(false);
    }
  };
  const body = () => ({
    title: f.title, authors: f.authors.split(',').map((a) => a.trim()).filter(Boolean), isbn: f.isbn.trim() || undefined, publisher: f.publisher.trim() || undefined,
    year: f.year ? Number(f.year) : undefined, subject: f.subject.trim() || undefined, rack: f.rack.trim() || undefined, copies: splitCodes(f.copies),
  });
  const save = useAction(() => ({ path: '/library/books', method: 'POST', body: body() }), { invalidate: ['library-books', 'library-summary'], success: t('common.saved'), onSuccess: onClose });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={t('library.addBook')} closeLabel={t('common.close')}
      footer={<Button onClick={() => save.mutate()} loading={save.isPending} disabled={!f.title.trim()}>{t('common.save')}</Button>}>
      <div className="grid gap-3">
        <div className="flex items-end gap-2">
          <Field label={t('library.isbn')} className="flex-1"><Input value={f.isbn} onChange={(e) => setF({ ...f, isbn: e.target.value })} inputMode="numeric" autoFocus onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void lookup(); } }} /></Field>
          <Button variant="secondary" onClick={() => void lookup()} loading={looking} disabled={f.isbn.trim().length < 10}><Search />{t('library.lookup')}</Button>
        </div>
        <Field label={t('library.bookTitle')}><Input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} maxLength={200} /></Field>
        <Field label={t('library.authors')} hint={t('library.authorsHint')}><Input value={f.authors} onChange={(e) => setF({ ...f, authors: e.target.value })} /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('library.publisher')}><Input value={f.publisher} onChange={(e) => setF({ ...f, publisher: e.target.value })} /></Field>
          <Field label={t('library.year')}><Input inputMode="numeric" value={f.year} onChange={(e) => setF({ ...f, year: e.target.value.replace(/\D/g, '').slice(0, 4) })} /></Field>
          <Field label={t('library.subject')}><Input value={f.subject} onChange={(e) => setF({ ...f, subject: e.target.value })} /></Field>
          <Field label={t('library.rack')}><Input value={f.rack} onChange={(e) => setF({ ...f, rack: e.target.value })} /></Field>
        </div>
        <Field label={t('library.copies')} hint={t('library.copiesHint')}><Input value={f.copies} onChange={(e) => setF({ ...f, copies: e.target.value })} /></Field>
      </div>
    </Dialog>
  );
}

function CopiesDialog({ book, onClose }: { book: BookRow; onClose: () => void }) {
  const t = useTranslations();
  const [codes, setCodes] = useState('');
  const save = useAction(() => ({ path: `/library/books/${book.id}/copies`, method: 'POST', body: { copies: splitCodes(codes) } }), { invalidate: ['library-books', 'library-summary'], success: t('common.saved'), onSuccess: onClose });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={t('library.addCopies')} description={book.title} closeLabel={t('common.close')}
      footer={<Button onClick={() => save.mutate()} loading={save.isPending} disabled={!splitCodes(codes).length}>{t('common.save')}</Button>}>
      <Field label={t('library.copies')} hint={t('library.copiesHint')}><Input value={codes} onChange={(e) => setCodes(e.target.value)} autoFocus /></Field>
    </Dialog>
  );
}

// ───────────── loans ─────────────

function Loans() {
  const t = useTranslations();
  const [status, setStatus] = useState<'open' | 'overdue' | 'returned'>('overdue');
  const q = useScopedQuery<LoanRow[]>(['library-loans', status], `/library/loans?status=${status}`);
  const [waiving, setWaiving] = useState<LoanRow | null>(null);
  return (
    <div className="grid gap-3">
      <div className="max-w-xs"><Field label={t('platformPage.status')}><Select value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>{(['overdue', 'open', 'returned'] as const).map((k) => <option key={k} value={k}>{t(`library.loanStatus.${k}`)}</option>)}</Select></Field></div>
      <QueryState isLoading={q.isLoading} error={q.error} skeleton={<Skeleton className="h-48" />}>
        {q.data?.length === 0 ? <EmptyState icon={<BookOpen />} title={t('library.noLoans')} /> : null}
        <Card className="divide-y divide-border">
          {q.data?.map((l) => (
            <div key={l.id} className="flex flex-wrap items-center gap-2 p-3 text-sm">
              <div className="min-w-0 flex-1">
                <p className="font-medium">{`${l.title} · ${l.accessionNo}`}</p>
                <p className="text-xs text-muted">{`${l.borrower} (${l.borrowerCode}) · ${t('library.issuedOn', { date: ddmmyyyy(l.issuedOn) })} · ${l.returnedOn ? t('library.returnedOn', { date: ddmmyyyy(l.returnedOn) }) : t('library.dueOn', { date: ddmmyyyy(l.dueOn) })}`}</p>
              </div>
              {l.overdueDays > 0 ? <Badge tone="bad">{t('library.daysOverdue', { count: l.overdueDays })}</Badge> : null}
              {l.lost ? <Badge tone="bad">{t('library.lost')}</Badge> : null}
              {l.fine > 0 ? <Badge tone={l.fineStatus === 'owed' ? 'warn' : undefined}>{`${inr(l.fine)} · ${t(`library.fineStatus.${l.fineStatus as 'owed'}`)}`}</Badge> : null}
              {l.fineStatus === 'owed' ? <Button size="sm" variant="ghost" onClick={() => setWaiving(l)}>{t('library.settleFine')}</Button> : null}
            </div>
          ))}
        </Card>
      </QueryState>
      {waiving ? <FineDialog loan={waiving} onClose={() => setWaiving(null)} /> : null}
    </div>
  );
}

function FineDialog({ loan, onClose }: { loan: LoanRow; onClose: () => void }) {
  const t = useTranslations();
  const [reason, setReason] = useState('');
  const decide = useAction((waive: boolean) => ({ path: `/library/loans/${loan.id}/fine`, method: 'POST', body: { waive, reason } }), { invalidate: ['library-loans'], success: t('common.saved'), onSuccess: onClose });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={t('library.settleFine')} description={`${loan.borrower} · ${inr(loan.fine)}`} closeLabel={t('common.close')}
      footer={<div className="flex gap-2"><Button variant="secondary" onClick={() => decide.mutate(true)} disabled={reason.trim().length < 3}>{t('library.waive')}</Button><Button onClick={() => decide.mutate(false)} disabled={reason.trim().length < 3}>{t('library.markPaid')}</Button></div>}>
      <Field label={t('library.reason')}><Input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} /></Field>
    </Dialog>
  );
}
