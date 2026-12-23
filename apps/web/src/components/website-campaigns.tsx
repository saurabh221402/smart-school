'use client';

import { Badge, Button, Card, CardBody, CardHeader, Dialog, EmptyState, Field, Input, Switch, Textarea, toast } from '@smartschool/ui';
import { Megaphone, Pencil, Plus, Send } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { api } from '@/lib/api';
import { todayIso } from '@/lib/people-types';
import { useAction, useScopedQuery } from '@/lib/query';
import { useErrorMessage } from './query-state';

interface Campaign { id: string; slug: string; title: string; headline: string; body: string | null; offer: string | null; classes: string[]; startsOn: string; endsOn: string; active: boolean; funnel: { enquiries: number; visits: number; applications: number; admitted: number } }
interface Preview { recipients: number; skippedNoConsent: number; credits: number; perMessage: number; balance: number }

/** FR-WEB-03 admission campaigns: landing pages with a funnel, and opt-in WhatsApp sends with the cost shown first. */
export function Campaigns() {
  const t = useTranslations();
  const q = useScopedQuery<Campaign[]>(['website-campaigns'], '/website/campaigns');
  const [editing, setEditing] = useState<Campaign | 'new' | null>(null);
  const [sending, setSending] = useState<Campaign | null>(null);
  return (
    <Card>
      <CardHeader title={t('campaigns.title')} description={t('campaigns.help')} action={<Button size="sm" onClick={() => setEditing('new')}><Plus />{t('campaigns.new')}</Button>} />
      <CardBody className="grid gap-3">
        {q.data?.length === 0 ? <EmptyState icon={<Megaphone />} title={t('campaigns.none')} /> : null}
        {q.data?.map((c) => (
          <div key={c.id} className="flex flex-wrap items-center gap-3 rounded-md border border-border p-3 text-sm">
            <div className="min-w-0 flex-1">
              <p className="font-medium">{c.title}</p>
              <p className="text-xs text-muted">{`/c/${c.slug} · ${c.startsOn} → ${c.endsOn}`}</p>
              <p className="mt-1 text-xs">{t('campaigns.funnel', c.funnel)}</p>
            </div>
            {!c.active ? <Badge>{t('campaigns.paused')}</Badge> : null}
            <Button size="sm" variant="ghost" onClick={() => setEditing(c)} aria-label={t('common.edit')}><Pencil /></Button>
            <Button size="sm" variant="secondary" onClick={() => setSending(c)}><Send />{t('campaigns.whatsapp')}</Button>
          </div>
        ))}
      </CardBody>
      {editing ? <CampaignDialog campaign={editing === 'new' ? null : editing} onClose={() => setEditing(null)} /> : null}
      {sending ? <BroadcastDialog campaign={sending} onClose={() => setSending(null)} /> : null}
    </Card>
  );
}

function CampaignDialog({ campaign, onClose }: { campaign: Campaign | null; onClose: () => void }) {
  const t = useTranslations();
  const [f, setF] = useState({ slug: campaign?.slug ?? 'admissions', title: campaign?.title ?? '', headline: campaign?.headline ?? '', body: campaign?.body ?? '', offer: campaign?.offer ?? '', classes: campaign?.classes.join(', ') ?? '', startsOn: campaign?.startsOn ?? todayIso(), endsOn: campaign?.endsOn ?? todayIso(), active: campaign?.active ?? true });
  const body = () => ({ ...f, body: f.body.trim() || undefined, offer: f.offer.trim() || undefined, classes: f.classes.split(',').map((x) => x.trim()).filter(Boolean) });
  const save = useAction(() => (campaign ? { path: `/website/campaigns/${campaign.id}`, method: 'PUT', body: body() } : { path: '/website/campaigns', method: 'POST', body: body() }), { invalidate: ['website-campaigns'], success: t('common.saved'), onSuccess: onClose });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={campaign ? t('campaigns.edit') : t('campaigns.new')} closeLabel={t('common.close')} className="max-w-xl"
      footer={<Button onClick={() => save.mutate()} loading={save.isPending} disabled={f.title.trim().length < 3 || f.headline.trim().length < 3}>{t('common.save')}</Button>}>
      <div className="grid gap-3">
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('campaigns.titleField')}><Input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} maxLength={120} /></Field>
          <Field label={t('campaigns.slug')} hint={t('campaigns.slugHint')}><Input value={f.slug} onChange={(e) => setF({ ...f, slug: e.target.value.toLowerCase() })} maxLength={42} /></Field>
        </div>
        <Field label={t('campaigns.headline')}><Input value={f.headline} onChange={(e) => setF({ ...f, headline: e.target.value })} maxLength={200} /></Field>
        <Field label={t('campaigns.offer')} optionalLabel={t('common.optional')}><Input value={f.offer} onChange={(e) => setF({ ...f, offer: e.target.value })} maxLength={200} /></Field>
        <Field label={t('campaigns.body')} optionalLabel={t('common.optional')}><Textarea value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} rows={4} maxLength={3000} /></Field>
        <Field label={t('campaigns.classes')} hint={t('campaigns.classesHint')}><Input value={f.classes} onChange={(e) => setF({ ...f, classes: e.target.value })} /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('settingsPage.from')}><Input type="date" value={f.startsOn} onChange={(e) => setF({ ...f, startsOn: e.target.value })} /></Field>
          <Field label={t('settingsPage.to')}><Input type="date" value={f.endsOn} min={f.startsOn} onChange={(e) => setF({ ...f, endsOn: e.target.value })} /></Field>
        </div>
        <label className="flex items-center gap-2 text-sm"><Switch checked={f.active} onCheckedChange={(v) => setF({ ...f, active: v })} aria-label={t('campaigns.activeLabel')} />{t('campaigns.activeLabel')}</label>
      </div>
    </Dialog>
  );
}

function BroadcastDialog({ campaign, onClose }: { campaign: Campaign; onClose: () => void }) {
  const t = useTranslations();
  const errorMessage = useErrorMessage();
  const [message, setMessage] = useState(campaign.headline);
  const [months, setMonths] = useState('12');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const body = () => ({ campaignId: campaign.id, message, months: Math.max(1, Math.min(24, Number(months) || 12)) });
  const check = async () => {
    setBusy(true);
    try {
      setPreview(await api<Preview>('/website/broadcasts/preview', { method: 'POST', body: body() }));
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const send = async () => {
    if (!preview) return;
    setBusy(true);
    try {
      const r = await api<{ queued: number }>('/website/broadcasts', { method: 'POST', body: { ...body(), confirmCredits: preview.credits } });
      toast.success(t('campaigns.sent', { n: r.queued }));
      onClose();
    } catch (e) {
      toast.error(errorMessage(e));
      setPreview(null);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={t('campaigns.whatsapp')} description={t('campaigns.whatsappHelp')} closeLabel={t('common.close')}
      footer={preview ? <Button onClick={() => void send()} loading={busy} disabled={!preview.recipients || preview.credits > preview.balance}><Send />{t('campaigns.sendFor', { credits: preview.credits })}</Button> : <Button onClick={() => void check()} loading={busy} disabled={message.trim().length < 10}>{t('campaigns.checkCost')}</Button>}>
      <div className="grid gap-3">
        <Field label={t('campaigns.message')} hint={t('campaigns.messageHint')}><Textarea value={message} onChange={(e) => { setMessage(e.target.value); setPreview(null); }} rows={3} maxLength={300} /></Field>
        <Field label={t('campaigns.months')}><Input type="number" min={1} max={24} value={months} onChange={(e) => { setMonths(e.target.value); setPreview(null); }} className="w-24" /></Field>
        {preview ? (
          <div className="grid gap-1 rounded-md bg-surface-2 p-3 text-sm">
            <p>{t('campaigns.previewLine', { recipients: preview.recipients, skipped: preview.skippedNoConsent })}</p>
            <p className="font-medium">{t('campaigns.costLine', { credits: preview.credits, per: preview.perMessage, balance: preview.balance })}</p>
            {preview.credits > preview.balance ? <p className="text-danger">{t('campaigns.notEnough')}</p> : null}
          </div>
        ) : null}
      </div>
    </Dialog>
  );
}
