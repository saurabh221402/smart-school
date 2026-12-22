'use client';

import { useState } from 'react';

interface Labels { title: string; child: string; cls: string; guardian: string; mobile: string; message: string; visit: string; send: string; thanks: string; error: string }

/** FR-WEB-02 enquiry form: posts to the school's admissions inbox; WhatsApp acknowledgement follows. */
export function EnquiryForm({ slug, labels, color }: { slug: string; labels: Labels; color: string }) {
  const [state, setState] = useState<'idle' | 'busy' | 'done' | 'error'>('idle');
  const submit = async (form: HTMLFormElement) => {
    setState('busy');
    const data = Object.fromEntries(new FormData(form)) as Record<string, string>;
    const res = await fetch(`/api/v1/public/sites/${slug}/enquiries`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ childName: data.childName, classSought: data.classSought, guardianName: data.guardianName, mobile: data.mobile, message: data.message || undefined, wantsVisit: data.wantsVisit === 'on', website: data.website || undefined }),
    }).catch(() => null);
    setState(res?.ok ? 'done' : 'error');
  };
  if (state === 'done') return <p className="rounded-xl bg-white/90 p-6 text-center text-lg font-medium text-slate-800">{labels.thanks}</p>;
  const input = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-slate-900';
  return (
    <form onSubmit={(e) => { e.preventDefault(); void submit(e.currentTarget); }} className="grid gap-3 rounded-xl bg-white p-5 text-slate-900 shadow-lg sm:grid-cols-2">
      <h3 className="text-lg font-semibold sm:col-span-2">{labels.title}</h3>
      <label className="grid gap-1 text-sm">{labels.child}<input name="childName" required minLength={2} className={input} /></label>
      <label className="grid gap-1 text-sm">{labels.cls}<input name="classSought" required className={input} /></label>
      <label className="grid gap-1 text-sm">{labels.guardian}<input name="guardianName" required minLength={2} className={input} /></label>
      <label className="grid gap-1 text-sm">{labels.mobile}<input name="mobile" type="tel" inputMode="numeric" required className={input} /></label>
      <label className="grid gap-1 text-sm sm:col-span-2">{labels.message}<textarea name="message" rows={3} className={input} /></label>
      <input name="website" tabIndex={-1} autoComplete="off" className="hidden" aria-hidden />
      <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" name="wantsVisit" className="size-4" />{labels.visit}</label>
      {state === 'error' ? <p className="text-sm text-red-700 sm:col-span-2">{labels.error}</p> : null}
      <button type="submit" disabled={state === 'busy'} style={{ background: color }} className="rounded-lg px-4 py-3 font-semibold text-white disabled:opacity-60 sm:col-span-2">{labels.send}</button>
    </form>
  );
}
