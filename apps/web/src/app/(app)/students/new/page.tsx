'use client';

import { zAdmit } from '@smartschool/contracts';
import { Button, Card, CardBody, CardHeader, Field, Input, PageHeader, Select, Skeleton, Textarea, toast } from '@smartschool/ui';
import { Plus, Trash2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { type FormEvent, type ReactElement, useState } from 'react';
import { QueryState, useErrorMessage } from '@/components/query-state';
import { api, ApiError } from '@/lib/api';
import { type ClassesResponse, type FieldModes, sectionLabel } from '@/lib/people-types';
import { useScopedQuery } from '@/lib/query';
import type { Locale } from '@smartschool/i18n';

type Guardian = { name: string; relation: string; mobile: string; preferredLanguage: Locale; isPrimary: boolean };
const emptyGuardian = (isPrimary: boolean, relation = 'father'): Guardian => ({ name: '', relation, mobile: '', preferredLanguage: 'en', isPrimary });

/** FR-ADM-04 admit a student; honours the branch's field configuration (FR-TEN-07). */
export default function AdmitPage() {
  const t = useTranslations();
  const router = useRouter();
  const errorMessage = useErrorMessage();
  const classes = useScopedQuery<ClassesResponse>(['classes'], '/academics/classes');
  const fields = useScopedQuery<FieldModes>(['fields'], '/settings/fields');
  const [f, setF] = useState<Record<string, string>>({});
  const [guardians, setGuardians] = useState<Guardian[]>([emptyGuardian(true, 'father'), emptyGuardian(false, 'mother')]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const mode = (field: string) => fields.data?.student?.[field] ?? 'optional';
  const set = (k: string) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  const err = (k: string) => (errors[k] ? (t.has(errors[k] as 'errors.invalidMobile') ? t(errors[k] as 'errors.invalidMobile') : t('errors.VALIDATION_FAILED')) : undefined);

  /** Renders a field unless hidden; marks required ones. */
  const F = (key: string, label: string, control: ReactElement<Record<string, unknown>>, hint?: string) =>
    mode(key) === 'hidden' ? null : (
      <Field label={label} hint={hint} error={err(key)} optionalLabel={mode(key) === 'required' ? t('common.required') : t('common.optional')}>
        {control}
      </Field>
    );

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const body = {
      ...Object.fromEntries(Object.entries(f).filter(([, v]) => v !== '')),
      address: { line1: f.addressLine1 || undefined, city: f.city || undefined, state: f.state || undefined, pincode: f.pincode || undefined },
      guardians: guardians.filter((g) => g.name || g.mobile),
    } as Record<string, unknown>;
    for (const k of ['addressLine1', 'city', 'state', 'pincode']) delete body[k];
    if (body.rollNo) body.rollNo = Number(body.rollNo);
    const parsed = zAdmit.safeParse(body);
    if (!parsed.success) {
      setErrors(Object.fromEntries(parsed.error.issues.map((i) => [i.path.join('.'), i.message.startsWith('errors.') ? i.message : 'invalid'])));
      toast.error(t('errors.VALIDATION_FAILED'));
      return;
    }
    setErrors({});
    setBusy(true);
    try {
      const res = await api<{ id: string; admissionNo: string }>('/students', { method: 'POST', body });
      toast.success(t('students.admitted', { no: res.admissionNo }));
      router.push(`/students/${res.id}`);
    } catch (e2) {
      if (e2 instanceof ApiError && Array.isArray(e2.details?.fields)) {
        setErrors(Object.fromEntries((e2.details.fields as Array<{ path: string; message: string }>).map((x) => [x.path, x.message])));
      }
      toast.error(errorMessage(e2));
    } finally {
      setBusy(false);
    }
  };

  const updateGuardian = (i: number, patch: Partial<Guardian>) =>
    setGuardians((gs) => gs.map((g, j) => (j === i ? { ...g, ...patch } : patch.isPrimary ? { ...g, isPrimary: false } : g)));

  return (
    <>
      <PageHeader title={t('students.admit')} description={t('students.admitHelp')} />
      <QueryState isLoading={classes.isLoading || fields.isLoading} error={classes.error ?? fields.error} skeleton={<Skeleton className="h-96" />}>
        <form onSubmit={submit} className="grid gap-5" noValidate>
          <Card>
            <CardHeader title={t('students.sections.admission')} />
            <CardBody className="grid gap-4 sm:grid-cols-2">
              <Field label={t('students.classSection')} error={err('sectionId')} optionalLabel={t('common.required')}>
                <Select value={f.sectionId ?? ''} onChange={set('sectionId')} required>
                  <option value="">{t('students.chooseSection')}</option>
                  {(classes.data?.classes ?? []).flatMap((c) => c.sections.map((s) => <option key={s.id} value={s.id}>{sectionLabel(c, s)}</option>))}
                </Select>
              </Field>
              <Field label={t('students.admissionNo')} hint={t('students.admissionNoHint')} error={err('admissionNo')}>
                <Input value={f.admissionNo ?? ''} onChange={set('admissionNo')} />
              </Field>
              <Field label={t('students.admittedOn')} optionalLabel={t('common.optional')}>
                <Input type="date" value={f.admittedOn ?? ''} onChange={set('admittedOn')} />
              </Field>
              <Field label={t('students.rollNo')} hint={t('students.rollNoHint')}>
                <Input type="number" inputMode="numeric" min={1} value={f.rollNo ?? ''} onChange={(e) => setF((x) => ({ ...x, rollNo: e.target.value }))} />
              </Field>
            </CardBody>
          </Card>

          <Card>
            <CardHeader title={t('students.sections.student')} />
            <CardBody className="grid gap-4 sm:grid-cols-3">
              <Field label={t('students.firstName')} error={err('firstName')} optionalLabel={t('common.required')}>
                <Input value={f.firstName ?? ''} onChange={set('firstName')} required autoComplete="off" />
              </Field>
              {F('middleName', t('students.middleName'), <Input value={f.middleName ?? ''} onChange={set('middleName')} autoComplete="off" />)}
              <Field label={t('students.lastName')} error={err('lastName')}>
                <Input value={f.lastName ?? ''} onChange={set('lastName')} autoComplete="off" />
              </Field>
              <Field label={t('students.dob')} error={err('dob')}>
                <Input type="date" value={f.dob ?? ''} onChange={set('dob')} />
              </Field>
              <Field label={t('students.gender')}>
                <Select value={f.gender ?? ''} onChange={set('gender')}>
                  <option value="">–</option>
                  <option value="female">{t('students.genders.female')}</option>
                  <option value="male">{t('students.genders.male')}</option>
                  <option value="other">{t('students.genders.other')}</option>
                </Select>
              </Field>
              {F('bloodGroup', t('students.bloodGroup'), (
                <Select value={f.bloodGroup ?? ''} onChange={set('bloodGroup')}>
                  <option value="">–</option>
                  {['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'].map((b) => <option key={b} value={b}>{b}</option>)}
                </Select>
              ))}
              {F('category', t('students.category'), (
                <Select value={f.category ?? ''} onChange={set('category')}>
                  <option value="">–</option>
                  {['GEN', 'OBC', 'SC', 'ST', 'EWS'].map((b) => <option key={b} value={b}>{b}</option>)}
                </Select>
              ))}
              {F('religion', t('students.religion'), <Input value={f.religion ?? ''} onChange={set('religion')} />)}
              {F('aadhaarLast4', t('students.aadhaarLast4'), <Input value={f.aadhaarLast4 ?? ''} onChange={set('aadhaarLast4')} inputMode="numeric" maxLength={4} />, t('students.aadhaarHint'))}
              {F('apaarId', t('students.apaarId'), <Input value={f.apaarId ?? ''} onChange={set('apaarId')} inputMode="numeric" maxLength={12} />)}
              {F('pen', t('students.pen'), <Input value={f.pen ?? ''} onChange={set('pen')} inputMode="numeric" maxLength={11} />)}
              {F('previousSchool', t('students.previousSchool'), <Input value={f.previousSchool ?? ''} onChange={set('previousSchool')} />)}
            </CardBody>
          </Card>

          {mode('address') !== 'hidden' ? (
            <Card>
              <CardHeader title={t('students.sections.address')} />
              <CardBody className="grid gap-4 sm:grid-cols-4">
                <Field label={t('students.addressLine')} className="sm:col-span-2" error={err('address')}>
                  <Input value={f.addressLine1 ?? ''} onChange={set('addressLine1')} autoComplete="street-address" />
                </Field>
                <Field label={t('students.city')}><Input value={f.city ?? ''} onChange={set('city')} /></Field>
                <Field label={t('students.pincode')} error={err('address.pincode')}><Input value={f.pincode ?? ''} onChange={set('pincode')} inputMode="numeric" maxLength={6} /></Field>
              </CardBody>
            </Card>
          ) : null}

          <Card>
            <CardHeader
              title={t('students.sections.guardians')}
              description={t('students.guardiansHelp')}
              action={guardians.length < 4 ? <Button type="button" size="sm" variant="secondary" onClick={() => setGuardians((g) => [...g, emptyGuardian(false, 'guardian')])}><Plus />{t('students.addGuardian')}</Button> : null}
            />
            <CardBody className="grid gap-4">
              {guardians.map((g, i) => (
                <div key={i} className="grid gap-3 rounded-lg border border-border p-3 sm:grid-cols-[1fr_9rem_11rem_7rem_auto] sm:items-end">
                  <Field label={t('students.guardianName')} error={err(`guardians.${i}.name`)}>
                    <Input value={g.name} onChange={(e) => updateGuardian(i, { name: e.target.value })} />
                  </Field>
                  <Field label={t('students.relation')}>
                    <Select value={g.relation} onChange={(e) => updateGuardian(i, { relation: e.target.value })}>
                      {['father', 'mother', 'guardian', 'grandparent', 'sibling', 'other'].map((r) => <option key={r} value={r}>{t(`students.relations.${r as 'father'}`)}</option>)}
                    </Select>
                  </Field>
                  <Field label={t('auth.mobile')} error={err(`guardians.${i}.mobile`)}>
                    <Input type="tel" inputMode="numeric" value={g.mobile} onChange={(e) => updateGuardian(i, { mobile: e.target.value })} />
                  </Field>
                  <Field label={t('common.language')}>
                    <Select value={g.preferredLanguage} onChange={(e) => updateGuardian(i, { preferredLanguage: e.target.value as 'en' })}>
                      <option value="en">{t('settingsPage.options.en')}</option>
                      <option value="hi">{t('settingsPage.options.hi')}</option>
                    </Select>
                  </Field>
                  <div className="flex items-center gap-2 pb-2">
                    <label className="flex items-center gap-1.5 text-sm">
                      <input type="radio" name="primary" className="accent-[var(--brand)]" checked={g.isPrimary} onChange={() => updateGuardian(i, { isPrimary: true })} />
                      {t('students.primary')}
                    </label>
                    {guardians.length > 1 ? (
                      <Button type="button" size="icon" variant="ghost" aria-label={t('common.delete')} onClick={() => setGuardians((gs) => gs.filter((_, j) => j !== i))}><Trash2 /></Button>
                    ) : null}
                  </div>
                </div>
              ))}
              {errors.guardians ? <p className="text-sm text-danger">{t('students.guardianRequired')}</p> : null}
            </CardBody>
          </Card>

          {mode('medicalNotes') !== 'hidden' ? (
            <Card>
              <CardHeader title={t('students.medicalNotes')} description={t('students.medicalHelp')} />
              <CardBody>
                <Textarea value={f.medicalNotes ?? ''} onChange={set('medicalNotes')} maxLength={1000} aria-label={t('students.medicalNotes')} />
              </CardBody>
            </Card>
          ) : null}

          <div className="sticky bottom-20 z-10 flex justify-end gap-2 rounded-lg border border-border bg-surface/95 p-3 backdrop-blur md:bottom-4">
            <Button type="button" variant="secondary" onClick={() => router.back()}>{t('common.cancel')}</Button>
            <Button type="submit" loading={busy}>{t('students.admit')}</Button>
          </div>
        </form>
      </QueryState>
    </>
  );
}
