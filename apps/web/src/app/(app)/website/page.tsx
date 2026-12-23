'use client';

import { Badge, Button, Card, CardBody, CardHeader, Field, Input, PageHeader, Skeleton, Switch, Textarea, toast } from '@smartschool/ui';
import { useQueryClient } from '@tanstack/react-query';
import { ExternalLink, Globe, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { QueryState, useErrorMessage } from '@/components/query-state';
import { apiUpload } from '@/lib/api';
import { Campaigns } from '@/components/website-campaigns';
import { useAction, useScopedQuery } from '@/lib/query';

interface Site { id: string; slug: string; published: boolean; brandColor: string; tagline: string | null; about: string | null; principalMessage: string | null; facilities: string[]; admissionInfo: string | null; feeInfo: string | null; contactEmail: string | null; mapUrl: string | null; academics: string | null; resultsHighlights: string | null; googleBusinessUrl: string | null; socialLinks: string[] }

/** FR-WEB-01 (basic): the school's public website, edited in plain fields; goes live instantly. */
export default function WebsitePage() {
  const t = useTranslations();
  const q = useScopedQuery<Site>(['website'], '/website');
  return (
    <>
      <PageHeader title={t('website.title')} description={t('website.description')} />
      <QueryState isLoading={q.isLoading} error={q.error} skeleton={<Skeleton className="h-96" />}>
        {q.data ? <Editor key={q.dataUpdatedAt} site={q.data} /> : null}
      </QueryState>
    </>
  );
}

function Editor({ site }: { site: Site }) {
  const t = useTranslations();
  const [f, setF] = useState({ ...site, facilitiesText: site.facilities.join('\n'), socialText: (site.socialLinks ?? []).join('\n') });
  const save = useAction(
    (published?: boolean) => ({
      path: '/website',
      method: 'PUT',
      body: {
        slug: f.slug, brandColor: f.brandColor, tagline: f.tagline ?? '', about: f.about ?? '', principalMessage: f.principalMessage ?? '', admissionInfo: f.admissionInfo ?? '', feeInfo: f.feeInfo ?? '', academics: f.academics ?? '', resultsHighlights: f.resultsHighlights ?? '',
        contactEmail: f.contactEmail ?? '', mapUrl: f.mapUrl ?? '', googleBusinessUrl: f.googleBusinessUrl ?? '', socialLinks: f.socialText.split('\n').map((x) => x.trim()).filter(Boolean).slice(0, 6), facilities: f.facilitiesText.split('\n').map((x) => x.trim()).filter(Boolean),
        ...(published !== undefined ? { published } : {}),
      },
    }),
    { invalidate: ['website'], success: t('settingsPage.saved') },
  );
  const url = `/s/${site.slug}`;
  return (
    <div className="grid gap-5">
      <Card>
        <CardBody className="flex flex-wrap items-center gap-3 pt-4">
          <Globe className="size-5 text-brand" />
          <span className="flex-1">
            <span className="block font-medium">{site.published ? t('website.live') : t('website.draft')}</span>
            <a href={url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-sm text-brand hover:underline">{url}<ExternalLink className="size-3" /></a>
          </span>
          <Badge tone={site.published ? 'good' : 'neutral'}>{site.published ? t('website.published') : t('website.notPublished')}</Badge>
          <label className="flex items-center gap-2 text-sm"><Switch checked={site.published} onCheckedChange={(v) => save.mutate(v)} />{t('website.publish')}</label>
        </CardBody>
      </Card>
      <Card>
        <CardHeader title={t('website.content')} description={t('website.contentHelp')} />
        <CardBody className="grid gap-4">
          <div className="grid gap-3 sm:grid-cols-[1fr_10rem]">
            <Field label={t('website.address')} hint={t('website.addressHint')}><Input value={f.slug} onChange={(e) => setF({ ...f, slug: e.target.value.toLowerCase() })} /></Field>
            <Field label={t('website.color')}><Input type="color" value={f.brandColor} onChange={(e) => setF({ ...f, brandColor: e.target.value })} className="h-10 p-1" /></Field>
          </div>
          <Field label={t('website.tagline')}><Input value={f.tagline ?? ''} onChange={(e) => setF({ ...f, tagline: e.target.value })} maxLength={160} /></Field>
          <Field label={t('website.about')}><Textarea value={f.about ?? ''} onChange={(e) => setF({ ...f, about: e.target.value })} rows={5} /></Field>
          <Field label={t('website.principalMessage')}><Textarea value={f.principalMessage ?? ''} onChange={(e) => setF({ ...f, principalMessage: e.target.value })} rows={4} /></Field>
          <Field label={t('website.facilities')} hint={t('website.facilitiesHint')}><Textarea value={f.facilitiesText} onChange={(e) => setF({ ...f, facilitiesText: e.target.value })} rows={4} /></Field>
          <Field label={t('website.academics')} optionalLabel={t('common.optional')}><Textarea value={f.academics ?? ''} onChange={(e) => setF({ ...f, academics: e.target.value })} rows={3} /></Field>
          <Field label={t('website.results')} optionalLabel={t('common.optional')}><Textarea value={f.resultsHighlights ?? ''} onChange={(e) => setF({ ...f, resultsHighlights: e.target.value })} rows={3} placeholder={t('website.resultsHint')} /></Field>
          <Field label={t('website.admissionInfo')}><Textarea value={f.admissionInfo ?? ''} onChange={(e) => setF({ ...f, admissionInfo: e.target.value })} rows={4} /></Field>
          <Field label={t('website.feeInfo')}><Textarea value={f.feeInfo ?? ''} onChange={(e) => setF({ ...f, feeInfo: e.target.value })} rows={3} /></Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t('staff.email')} optionalLabel={t('common.optional')}><Input type="email" value={f.contactEmail ?? ''} onChange={(e) => setF({ ...f, contactEmail: e.target.value })} /></Field>
            <Field label={t('website.map')} optionalLabel={t('common.optional')}><Input value={f.mapUrl ?? ''} onChange={(e) => setF({ ...f, mapUrl: e.target.value })} placeholder="https://maps.google.com/…" /></Field>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t('website.googleBusiness')} hint={t('website.googleBusinessHint')} optionalLabel={t('common.optional')}><Input value={f.googleBusinessUrl ?? ''} onChange={(e) => setF({ ...f, googleBusinessUrl: e.target.value })} placeholder="https://g.page/…" /></Field>
            <Field label={t('website.social')} hint={t('website.socialHint')} optionalLabel={t('common.optional')}><Textarea value={f.socialText} onChange={(e) => setF({ ...f, socialText: e.target.value })} rows={2} /></Field>
          </div>
          <div><Button onClick={() => save.mutate(undefined)} loading={save.isPending}>{t('common.save')}</Button></div>
        </CardBody>
      </Card>
      <Campaigns />
      <Gallery />
    </div>
  );
}

/** FR-WEB-01 gallery: photos uploaded here appear on the public site within a minute. */
function Gallery() {
  const t = useTranslations();
  const qc = useQueryClient();
  const errorMessage = useErrorMessage();
  const q = useScopedQuery<Array<{ id: string; url: string }>>(['website-gallery'], '/website/gallery');
  const remove = useAction((id: string) => ({ path: `/website/gallery/${id}`, method: 'DELETE' }), { invalidate: ['website-gallery'] });
  const [busy, setBusy] = useState(false);
  const upload = async (files: FileList | null) => {
    if (!files?.length) return;
    setBusy(true);
    try {
      for (const file of Array.from(files).slice(0, 12)) {
        const form = new FormData();
        form.set('file', file);
        await apiUpload('/website/gallery', form);
      }
      await qc.invalidateQueries({ queryKey: ['website-gallery'] });
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card>
      <CardHeader title={t('website.gallery')} description={t('website.galleryHint')} action={<label className="inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-md border border-border px-3 text-sm">{busy ? t('common.loading') : t('website.addPhotos')}<input type="file" accept="image/jpeg,image/png" multiple className="sr-only" onChange={(e) => void upload(e.target.files)} /></label>} />
      <CardBody>
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {q.data?.map((p) => (
            <li key={p.id} className="relative">
              {/* eslint-disable-next-line @next/next/no-img-element -- signed URL */}
              <img src={p.url} alt="" className="aspect-[4/3] w-full rounded-md object-cover" />
              <Button size="sm" variant="secondary" className="absolute right-1 top-1" onClick={() => remove.mutate(p.id)} aria-label={t('common.delete')}><Trash2 /></Button>
            </li>
          ))}
        </ul>
      </CardBody>
    </Card>
  );
}
