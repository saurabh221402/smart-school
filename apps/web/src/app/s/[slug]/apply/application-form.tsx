'use client';

import { useState } from 'react';

interface Labels {
  child: string; firstName: string; lastName: string; dob: string; gender: string; genders: Record<'male' | 'female' | 'other', string>; cls: string; previousSchool: string;
  guardian: string; guardianName: string; relation: string; relations: Record<'father' | 'mother' | 'guardian', string>; mobile: string; email: string; submit: string; error: string; consent: string;
}

const newKey = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);

/** Posts the application, then goes to the payment page (registration fee) or the status page. */
export function ApplicationForm({ slug, classes, labels }: { slug: string; classes: string[]; labels: Labels }) {
  const [state, setState] = useState<'idle' | 'busy' | 'error'>('idle');
  const [key] = useState(newKey);
  const submit = async (form: HTMLFormElement) => {
    setState('busy');
    const d = Object.fromEntries(new FormData(form)) as Record<string, string>;
    const body = {
      classSought: d.classSought,
      child: { firstName: d.firstName, lastName: d.lastName || undefined, dob: d.dob, gender: d.gender || undefined, previousSchool: d.previousSchool || undefined },
      guardians: [{ name: d.guardianName, relation: d.relation, mobile: d.mobile, email: d.email || undefined }],
      website: d.website || undefined,
    };
    const res = await fetch(`/api/v1/public/sites/${slug}/applications`, { method: 'POST', headers: { 'content-type': 'application/json', 'idempotency-key': key }, body: JSON.stringify(body) }).catch(() => null);
    if (!res?.ok) return setState('error');
    const r = (await res.json()) as { checkoutUrl: string | null; statusUrl: string };
    window.location.assign(r.checkoutUrl ?? r.statusUrl);
  };
  const input = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-slate-900';
  const label = 'grid gap-1 text-sm';
  return (
    <form onSubmit={(e) => { e.preventDefault(); void submit(e.currentTarget); }} className="grid gap-5 rounded-xl bg-white p-5 shadow sm:p-6">
      <fieldset className="grid gap-3 sm:grid-cols-2">
        <legend className="mb-2 text-lg font-semibold">{labels.child}</legend>
        <label className={label}>{labels.firstName}<input name="firstName" required maxLength={60} className={input} /></label>
        <label className={label}>{labels.lastName}<input name="lastName" maxLength={60} className={input} /></label>
        <label className={label}>{labels.dob}<input name="dob" type="date" required className={input} /></label>
        <label className={label}>{labels.gender}
          <select name="gender" className={input} defaultValue="">
            <option value="" />
            {(['male', 'female', 'other'] as const).map((g) => <option key={g} value={g}>{labels.genders[g]}</option>)}
          </select>
        </label>
        <label className={label}>{labels.cls}
          {classes.length ? (
            <select name="classSought" required className={input}>{classes.map((c) => <option key={c} value={c}>{c}</option>)}</select>
          ) : <input name="classSought" required maxLength={30} className={input} />}
        </label>
        <label className={label}>{labels.previousSchool}<input name="previousSchool" maxLength={160} className={input} /></label>
      </fieldset>
      <fieldset className="grid gap-3 sm:grid-cols-2">
        <legend className="mb-2 text-lg font-semibold">{labels.guardian}</legend>
        <label className={label}>{labels.guardianName}<input name="guardianName" required minLength={2} maxLength={120} className={input} /></label>
        <label className={label}>{labels.relation}
          <select name="relation" className={input}>{(['father', 'mother', 'guardian'] as const).map((r) => <option key={r} value={r}>{labels.relations[r]}</option>)}</select>
        </label>
        <label className={label}>{labels.mobile}<input name="mobile" type="tel" inputMode="numeric" pattern="[6-9][0-9]{9}" required className={input} /></label>
        <label className={label}>{labels.email}<input name="email" type="email" className={input} /></label>
      </fieldset>
      <input name="website" tabIndex={-1} autoComplete="off" className="hidden" aria-hidden />
      <p className="text-xs text-slate-600">{labels.consent}</p>
      {state === 'error' ? <p className="text-sm text-red-700">{labels.error}</p> : null}
      <button type="submit" disabled={state === 'busy'} className="rounded-lg bg-blue-700 px-4 py-3 font-semibold text-white disabled:opacity-60">{labels.submit}</button>
    </form>
  );
}
