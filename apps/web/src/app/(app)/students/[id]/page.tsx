'use client';

import { Badge, Button, Card, CardBody, CardHeader, DataList, Dialog, EmptyState, Field, Input, Select, Skeleton, Textarea, toast } from '@smartschool/ui';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, FileUp, Phone, Plus, ShieldCheck, Trash2, UserMinus } from 'lucide-react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { type FormEvent, type ReactNode, useRef, useState } from 'react';
import { QueryState, useErrorMessage } from '@/components/query-state';
import { api, apiUpload } from '@/lib/api';
import { inr, type StudentFees, toPaise } from '@/lib/fees';
import { type ClassesResponse, ddmmyyyy, fullName, sectionLabel, type StudentProfile, todayIso } from '@/lib/people-types';
import { can } from '@/lib/nav';
import { useAction, useScopedQuery } from '@/lib/query';
import { useShellContext } from '@/lib/use-context';
import { BusCard } from '@/components/bus-card';
import { LibraryCard } from '@/components/library-card';
import { CertificateRequestsCard, ProgressCard, StudentLoginCard } from '@/components/student-progress';

interface Doc { id: string; type: string; createdAt: string; mime?: string; size?: number; name?: string }

export default function StudentProfilePage() {
  const t = useTranslations();
  const { id } = useParams<{ id: string }>();
  const q = useScopedQuery<StudentProfile>(['student', id], `/students/${id}`);
  const ctx = useShellContext();
  const s = q.data;
  const current = s?.enrolments.find((e) => e.isCurrent);

  return (
    <>
      <Link href="/students" className="mb-3 inline-flex items-center gap-1 text-sm text-muted hover:text-foreground"><ArrowLeft className="size-4" />{t('nav.students')}</Link>
      <QueryState isLoading={q.isLoading} error={q.error} retry={() => void q.refetch()} skeleton={<Skeleton className="h-96" />}>
        {s ? (
          <div className="grid gap-5">
            <Card className="p-4 sm:p-5">
              <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
                <Photo studentId={s.id} hasPhoto={!!s.photoFileId} name={s.firstName} />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">{fullName(s)}</h1>
                    <Badge tone={s.status === 'active' ? 'good' : 'warn'}>{t(`students.statuses.${s.status === 'passed_out' ? 'passed_out' : s.status}`)}</Badge>
                  </div>
                  <p className="mt-1 text-sm text-muted">
                    {[s.admissionNo, current ? `${current.className}-${current.sectionName}` : null, current?.rollNo ? t('students.rollShort', { roll: current.rollNo }) : null].filter(Boolean).join(' · ')}
                  </p>
                  <div className="mt-3 flex items-center gap-3">
                    <div className="h-2 w-40 overflow-hidden rounded-full bg-surface-2" role="progressbar" aria-valuenow={s.completeness} aria-valuemin={0} aria-valuemax={100} aria-label={t('students.completeness')}>
                      <div className="h-full rounded-full bg-brand" style={{ width: `${s.completeness}%` }} />
                    </div>
                    <span className="text-xs text-muted">{t('students.completenessValue', { pct: s.completeness })}</span>
                  </div>
                </div>
                {s.canManage && s.status === 'active' ? <ProfileActions student={s} /> : null}
              </div>
            </Card>

            {s.status === 'active' ? <ProgressCard studentId={s.id} /> : null}
            <div className="grid gap-5 lg:grid-cols-2">
              <DetailsCard s={s} />
              <GuardiansCard s={s} />
              {can(ctx.data, 'fees.view') ? <FeesCard s={s} /> : null}
              <AttendanceCard s={s} />
              {s.status === 'active' && can(ctx.data, 'transport.track') && ctx.data?.entitlements.includes('transport') && !ctx.data.disabledModules.includes('transport') ? <BusCard studentId={s.id} /> : null}
              {can(ctx.data, 'library.view') && ctx.data?.entitlements.includes('library') && !ctx.data.disabledModules.includes('library') ? <LibraryCard studentId={s.id} /> : null}
              <EnrolmentCard s={s} />
              <DocumentsCard s={s} />
              {can(ctx.data, 'certificates.issue') ? <CertificatesCard s={s} /> : null}
              {s.status === 'active' && (can(ctx.data, 'certificates.issue') || can(ctx.data, 'certificates.request')) ? <CertificateRequestsCard studentId={s.id} canIssue={can(ctx.data, 'certificates.issue')} canRequest={can(ctx.data, 'certificates.request')} /> : null}
              {s.status === 'active' && (can(ctx.data, 'students.manage') || ctx.data?.permissions['students.view'] === 'S') ? <StudentLoginCard studentId={s.id} canManage={can(ctx.data, 'students.manage')} /> : null}
            </div>
          </div>
        ) : null}
      </QueryState>
    </>
  );
}

function Photo({ studentId, hasPhoto, name }: { studentId: string; hasPhoto: boolean; name: string }) {
  const url = useScopedQuery<{ url: string }>(['student-photo', studentId], hasPhoto ? `/students/${studentId}/photo` : null, { staleTime: 5 * 60_000 });
  return url.data ? (
    // eslint-disable-next-line @next/next/no-img-element -- short-lived signed URL, not optimizable
    <img src={url.data.url} alt={name} className="size-20 rounded-2xl object-cover" />
  ) : (
    <div aria-hidden className="grid size-20 place-items-center rounded-2xl bg-brand-soft text-2xl font-semibold text-brand">{name.slice(0, 1).toUpperCase()}</div>
  );
}

function Row({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-2 text-sm">
      <dt className="text-muted">{label}</dt>
      <dd className="text-right font-medium">{value || '–'}</dd>
    </div>
  );
}

function DetailsCard({ s }: { s: StudentProfile }) {
  const t = useTranslations();
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ firstName: s.firstName, lastName: s.lastName ?? '', dob: s.dob?.slice(0, 10) ?? '', apaarId: s.apaarId ?? '', pen: s.pen ?? '', bloodGroup: s.bloodGroup ?? '', medicalNotes: s.medicalNotes ?? '' });
  const save = useAction(() => ({ path: `/students/${s.id}`, method: 'PATCH', body: Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v === '' ? undefined : v])) }), {
    invalidate: ['student'],
    success: t('settingsPage.saved'),
    onSuccess: () => setOpen(false),
  });
  return (
    <Card>
      <CardHeader title={t('students.sections.student')} action={s.canManage ? <Button size="sm" variant="ghost" onClick={() => setOpen(true)}>{t('common.edit')}</Button> : null} />
      <CardBody>
        <dl className="divide-y divide-border">
          <Row label={t('students.dob')} value={ddmmyyyy(s.dob)} />
          <Row label={t('students.gender')} value={s.gender ? t(`students.genders.${s.gender}`) : null} />
          <Row label={t('students.bloodGroup')} value={s.bloodGroup} />
          <Row label={t('students.category')} value={s.category} />
          <Row label={t('students.apaarId')} value={s.apaarId ?? <Badge tone="warn">{t('students.missing')}</Badge>} />
          <Row label={t('students.pen')} value={s.pen ?? <Badge tone="warn">{t('students.missing')}</Badge>} />
          <Row label={t('students.aadhaarLast4')} value={s.aadhaarLast4 ? `•••• ${s.aadhaarLast4}` : null} />
          <Row label={t('students.addressLine')} value={[s.address.line1, s.address.city, s.address.pincode].filter(Boolean).join(', ')} />
          <Row label={t('students.admittedOn')} value={ddmmyyyy(s.admittedOn)} />
          {s.medicalNotes ? <Row label={t('students.medicalNotes')} value={<span className="text-danger">{s.medicalNotes}</span>} /> : null}
          {s.status === 'left' ? <Row label={t('students.leftOn')} value={`${ddmmyyyy(s.leftOn)} · ${s.leftReason ?? ''}`} /> : null}
        </dl>
      </CardBody>
      <Dialog open={open} onOpenChange={setOpen} title={t('common.edit')} closeLabel={t('common.close')} footer={<><Button variant="secondary" onClick={() => setOpen(false)}>{t('common.cancel')}</Button><Button onClick={() => save.mutate()} loading={save.isPending}>{t('common.save')}</Button></>}>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('students.firstName')}><Input value={f.firstName} onChange={(e) => setF({ ...f, firstName: e.target.value })} /></Field>
          <Field label={t('students.lastName')}><Input value={f.lastName} onChange={(e) => setF({ ...f, lastName: e.target.value })} /></Field>
          <Field label={t('students.dob')}><Input type="date" value={f.dob} onChange={(e) => setF({ ...f, dob: e.target.value })} /></Field>
          <Field label={t('students.bloodGroup')}><Input value={f.bloodGroup} onChange={(e) => setF({ ...f, bloodGroup: e.target.value.toUpperCase() })} maxLength={3} /></Field>
          <Field label={t('students.apaarId')}><Input value={f.apaarId} inputMode="numeric" maxLength={12} onChange={(e) => setF({ ...f, apaarId: e.target.value })} /></Field>
          <Field label={t('students.pen')}><Input value={f.pen} inputMode="numeric" maxLength={11} onChange={(e) => setF({ ...f, pen: e.target.value })} /></Field>
          <Field label={t('students.medicalNotes')} className="sm:col-span-2"><Textarea value={f.medicalNotes} onChange={(e) => setF({ ...f, medicalNotes: e.target.value })} /></Field>
        </div>
      </Dialog>
    </Card>
  );
}

function GuardiansCard({ s }: { s: StudentProfile }) {
  const t = useTranslations();
  const [open, setOpen] = useState(false);
  const [g, setG] = useState({ name: '', relation: 'guardian', mobile: '' });
  const add = useAction(() => ({ path: `/students/${s.id}/guardians`, method: 'POST', body: g }), { invalidate: ['student'], onSuccess: () => { setOpen(false); setG({ name: '', relation: 'guardian', mobile: '' }); } });
  const remove = useAction((linkId: string) => ({ path: `/students/${s.id}/guardians/${linkId}`, method: 'DELETE' }), { invalidate: ['student'] });
  return (
    <Card>
      <CardHeader title={t('students.sections.guardians')} action={s.canManage && s.guardians.length < 4 ? <Button size="sm" variant="ghost" onClick={() => setOpen(true)}><Plus />{t('students.addGuardian')}</Button> : null} />
      <CardBody className="grid gap-2">
        {s.guardians.map((g2) => (
          <div key={g2.linkId} className="flex items-center gap-3 rounded-lg border border-border p-3">
            <div className="min-w-0 flex-1">
              <p className="flex flex-wrap items-center gap-2 font-medium">
                {g2.name}
                <span className="text-xs font-normal text-muted">{t(`students.relations.${g2.relation as 'father'}`)}</span>
                {g2.isPrimary ? <Badge tone="brand">{t('students.primary')}</Badge> : null}
                {g2.activated ? <ShieldCheck className="size-4 text-success" aria-label={t('students.activated')} /> : null}
              </p>
              {g2.mobile ? <p className="mt-0.5 flex items-center gap-1 text-sm text-muted"><Phone className="size-3" />{g2.mobile}</p> : null}
            </div>
            {s.canManage && s.guardians.length > 1 ? <Button size="icon" variant="ghost" aria-label={t('common.delete')} onClick={() => remove.mutate(g2.linkId)}><Trash2 /></Button> : null}
          </div>
        ))}
      </CardBody>
      <Dialog open={open} onOpenChange={setOpen} title={t('students.addGuardian')} closeLabel={t('common.close')} footer={<><Button variant="secondary" onClick={() => setOpen(false)}>{t('common.cancel')}</Button><Button onClick={() => add.mutate()} loading={add.isPending}>{t('common.save')}</Button></>}>
        <div className="grid gap-3">
          <Field label={t('students.guardianName')}><Input value={g.name} onChange={(e) => setG({ ...g, name: e.target.value })} /></Field>
          <Field label={t('students.relation')}>
            <Select value={g.relation} onChange={(e) => setG({ ...g, relation: e.target.value })}>
              {['father', 'mother', 'guardian', 'grandparent', 'sibling', 'other'].map((r) => <option key={r} value={r}>{t(`students.relations.${r as 'father'}`)}</option>)}
            </Select>
          </Field>
          <Field label={t('auth.mobile')}><Input type="tel" inputMode="numeric" value={g.mobile} onChange={(e) => setG({ ...g, mobile: e.target.value })} /></Field>
        </div>
      </Dialog>
    </Card>
  );
}

function EnrolmentCard({ s }: { s: StudentProfile }) {
  const t = useTranslations();
  return (
    <Card>
      <CardHeader title={t('students.history')} />
      <CardBody>
        <DataList
          rows={s.enrolments}
          rowKey={(e) => e.id}
          columns={[
            { key: 'y', header: t('school.yearName'), cell: (e) => <span className="flex items-center gap-2">{e.academicYear}{e.isCurrent ? <Badge tone="good">{t('school.current')}</Badge> : null}</span> },
            { key: 'c', header: t('students.classSection'), cell: (e) => `${e.className}-${e.sectionName}` },
            { key: 'r', header: t('students.rollNo'), align: 'right', cell: (e) => e.rollNo ?? '–' },
            { key: 's', header: t('students.status'), cell: (e) => t(`students.enrolmentStatuses.${e.status as 'active'}`) },
          ]}
        />
      </CardBody>
    </Card>
  );
}

const DOC_TYPES = ['photo', 'birth_certificate', 'transfer_certificate', 'aadhaar', 'report_card', 'other'] as const;

function DocumentsCard({ s }: { s: StudentProfile }) {
  const t = useTranslations();
  const qc = useQueryClient();
  const errorMessage = useErrorMessage();
  const docs = useScopedQuery<Doc[]>(['student-docs', s.id], `/students/${s.id}/documents`);
  const input = useRef<HTMLInputElement>(null);
  const [type, setType] = useState<(typeof DOC_TYPES)[number]>('birth_certificate');
  const [uploading, setUploading] = useState(false);
  const remove = useAction((docId: string) => ({ path: `/students/${s.id}/documents/${docId}`, method: 'DELETE' }), { invalidate: ['student-docs', 'student', 'student-photo'] });

  const upload = async (file: File) => {
    if (file.size > 10 * 1024 * 1024) return toast.error(t('errors.fileTooLarge'));
    setUploading(true);
    const form = new FormData();
    form.append('file', file);
    try {
      await apiUpload(`/students/${s.id}/documents?type=${type}`, form);
      toast.success(t('students.uploaded'));
      void qc.invalidateQueries({ queryKey: ['student-docs'] });
      void qc.invalidateQueries({ queryKey: ['student'] });
      void qc.invalidateQueries({ queryKey: ['student-photo'] });
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setUploading(false);
      if (input.current) input.current.value = '';
    }
  };

  const open = async (docId: string) => {
    const { url } = await api<{ url: string }>(`/students/${s.id}/documents/${docId}/url`);
    window.open(url, '_blank', 'noopener');
  };

  return (
    <Card>
      <CardHeader title={t('students.documents')} description={t('students.documentsHelp')} />
      <CardBody className="grid gap-3">
        {s.canManage ? (
          <div className="flex flex-wrap items-end gap-2">
            <Field label={t('school.type')} className="min-w-44 flex-1">
              <Select value={type} onChange={(e) => setType(e.target.value as 'other')}>
                {DOC_TYPES.map((d) => <option key={d} value={d}>{t(`students.docTypes.${d}`)}</option>)}
              </Select>
            </Field>
            <input ref={input} type="file" accept="application/pdf,image/jpeg,image/png" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f); }} />
            <Button variant="secondary" loading={uploading} onClick={() => input.current?.click()}><FileUp />{t('students.upload')}</Button>
          </div>
        ) : null}
        <QueryState isLoading={docs.isLoading} error={docs.error}>
          {(docs.data ?? []).length === 0 ? (
            <EmptyState title={t('students.noDocuments')} />
          ) : (
            <ul className="divide-y divide-border">
              {docs.data!.map((d) => (
                <li key={d.id} className="flex items-center gap-3 py-2 text-sm">
                  <button type="button" className="min-w-0 flex-1 truncate text-left font-medium text-brand hover:underline" onClick={() => void open(d.id)}>
                    {t(`students.docTypes.${d.type as 'other'}`)}
                  </button>
                  <span className="text-xs text-muted">{ddmmyyyy(d.createdAt)}</span>
                  {s.canManage ? <Button size="icon" variant="ghost" aria-label={t('common.delete')} onClick={() => remove.mutate(d.id)}><Trash2 /></Button> : null}
                </li>
              ))}
            </ul>
          )}
        </QueryState>
      </CardBody>
    </Card>
  );
}


function ProfileActions({ student }: { student: StudentProfile }) {
  const t = useTranslations();
  const classes = useScopedQuery<ClassesResponse>(['classes'], '/academics/classes');
  const [mode, setMode] = useState<'section' | 'leave' | null>(null);
  const [sectionId, setSectionId] = useState('');
  const [leave, setLeave] = useState({ leftOn: todayIso(), reason: '' });
  const move = useAction(() => ({ path: `/students/${student.id}/section`, method: 'PUT', body: { sectionId } }), { invalidate: ['student'], success: t('settingsPage.saved'), onSuccess: () => setMode(null) });
  const markLeft = useAction(() => ({ path: `/students/${student.id}/leave`, method: 'POST', body: leave }), { invalidate: ['student', 'students'], success: t('settingsPage.saved'), onSuccess: () => setMode(null) });
  return (
    <div className="flex flex-wrap gap-2">
      <Button variant="secondary" size="sm" onClick={() => setMode('section')}>{t('students.changeSection')}</Button>
      <Button variant="ghost" size="sm" onClick={() => setMode('leave')}><UserMinus />{t('students.markLeft')}</Button>
      <Dialog open={mode === 'section'} onOpenChange={(o) => setMode(o ? 'section' : null)} title={t('students.changeSection')} closeLabel={t('common.close')} footer={<Button onClick={() => move.mutate()} loading={move.isPending} disabled={!sectionId}>{t('common.save')}</Button>}>
        <Field label={t('students.classSection')}>
          <Select value={sectionId} onChange={(e) => setSectionId(e.target.value)}>
            <option value="">{t('students.chooseSection')}</option>
            {(classes.data?.classes ?? []).flatMap((c) => c.sections.map((s) => <option key={s.id} value={s.id}>{sectionLabel(c, s)}</option>))}
          </Select>
        </Field>
      </Dialog>
      <Dialog open={mode === 'leave'} onOpenChange={(o) => setMode(o ? 'leave' : null)} title={t('students.markLeft')} description={t('students.markLeftHelp')} closeLabel={t('common.close')} footer={<Button variant="danger" onClick={() => markLeft.mutate()} loading={markLeft.isPending} disabled={leave.reason.trim().length < 2}>{t('students.markLeft')}</Button>}>
        <form className="grid gap-3" onSubmit={(e: FormEvent) => { e.preventDefault(); markLeft.mutate(); }}>
          <Field label={t('students.leftOn')}><Input type="date" value={leave.leftOn} onChange={(e) => setLeave({ ...leave, leftOn: e.target.value })} /></Field>
          <Field label={t('students.reason')}><Input value={leave.reason} onChange={(e) => setLeave({ ...leave, reason: e.target.value })} /></Field>
        </form>
      </Dialog>
    </div>
  );
}

interface StudentAttendance { pct: number | null; days: number; counts: Record<string, number>; months: Array<{ month: string; pct: number | null }>; recent: Array<{ date: string; status: string }> }
interface LeaveRow { id: string; studentId: string; fromDate: string; toDate: string; reason: string; status: string }

/** Student attendance (FR-DSH-06 attendance part) and leave requests for parents (FR-ATT-05). */
function AttendanceCard({ s }: { s: StudentProfile }) {
  const t = useTranslations();
  const ctx = useShellContext();
  const q = useScopedQuery<StudentAttendance>(['student-attendance', s.id], `/attendance/students/${s.id}`);
  const canApply = can(ctx.data, 'leave.student.apply');
  const leaves = useScopedQuery<LeaveRow[]>(['leave-requests', s.id], canApply ? '/attendance/leave-requests' : null);
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ fromDate: todayIso(), toDate: todayIso(), reason: '' });
  const apply = useAction(() => ({ path: '/attendance/leave-requests', method: 'POST', body: { studentId: s.id, ...f, toDate: f.toDate < f.fromDate ? f.fromDate : f.toDate } }), {
    invalidate: ['leave-requests'],
    success: t('attendance.leaveSent'),
    onSuccess: () => { setOpen(false); setF({ fromDate: todayIso(), toDate: todayIso(), reason: '' }); },
  });
  const cancel = useAction((id: string) => ({ path: `/attendance/leave-requests/${id}`, method: 'DELETE' }), { invalidate: ['leave-requests'] });
  const a = q.data;
  return (
    <Card>
      <CardHeader title={t('nav.attendance')} action={canApply && s.status === 'active' ? <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>{t('attendance.applyLeave')}</Button> : null} />
      <CardBody className="grid gap-4">
        <QueryState isLoading={q.isLoading} error={q.error} skeleton={<Skeleton className="h-24" />}>
          {a && a.days > 0 ? (
            <>
              <div className="flex items-end gap-4">
                <p className={`text-4xl font-semibold tabular-nums ${a.pct !== null && a.pct < 75 ? 'text-danger' : ''}`}>{a.pct === null ? '–' : `${a.pct}%`}</p>
                <p className="pb-1 text-sm text-muted">{t('attendance.overDays', { n: a.days, absent: a.counts.absent ?? 0 })}</p>
              </div>
              <div className="flex h-16 items-end gap-1" aria-hidden>
                {a.months.map((m) => <div key={m.month} title={`${m.month}: ${m.pct ?? '–'}%`} className={`flex-1 rounded-t ${m.pct !== null && m.pct < 75 ? 'bg-danger/70' : 'bg-brand/70'}`} style={{ height: `${Math.max(6, m.pct ?? 0)}%` }} />)}
              </div>
              {a.recent.length ? (
                <ul className="flex flex-wrap gap-1.5">
                  {a.recent.map((r) => <li key={r.date}><Badge tone={r.status === 'absent' ? 'bad' : r.status === 'on_leave' ? 'brand' : 'warn'}>{`${ddmmyyyy(r.date)} · ${t(`attendance.status.${r.status as 'absent'}`)}`}</Badge></li>)}
                </ul>
              ) : null}
            </>
          ) : <EmptyState title={t('attendance.noData')} />}
        </QueryState>
        {canApply ? (
          <ul className="grid gap-1">
            {(leaves.data ?? []).filter((l) => l.studentId === s.id).slice(0, 5).map((l) => (
              <li key={l.id} className="flex items-center justify-between gap-2 text-sm">
                <span>{`${ddmmyyyy(l.fromDate)} → ${ddmmyyyy(l.toDate)} · ${l.reason}`}</span>
                <span className="flex items-center gap-2">
                  <Badge tone={l.status === 'approved' ? 'good' : l.status === 'rejected' ? 'bad' : 'neutral'}>{t(`attendance.leaveStatus.${l.status as 'pending'}`)}</Badge>
                  {l.status === 'pending' ? <Button size="sm" variant="ghost" onClick={() => cancel.mutate(l.id)}>{t('common.cancel')}</Button> : null}
                </span>
              </li>
            ))}
          </ul>
        ) : null}
      </CardBody>
      <Dialog open={open} onOpenChange={setOpen} title={t('attendance.applyLeave')} description={t('attendance.applyLeaveHelp')} closeLabel={t('common.close')} footer={<Button onClick={() => apply.mutate()} loading={apply.isPending} disabled={f.reason.trim().length < 3}>{t('notices.send')}</Button>}>
        <div className="grid gap-3">
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('settingsPage.from')}><Input type="date" value={f.fromDate} min={todayIso()} onChange={(e) => setF({ ...f, fromDate: e.target.value })} /></Field>
            <Field label={t('settingsPage.to')}><Input type="date" value={f.toDate} min={f.fromDate} onChange={(e) => setF({ ...f, toDate: e.target.value })} /></Field>
          </div>
          <Field label={t('students.reason')}><Textarea value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} maxLength={500} /></Field>
        </div>
      </Dialog>
    </Card>
  );
}

/** Fee status on the profile (FR-DSH-06 fee part); collect, pay or request a concession from here. */
function FeesCard({ s }: { s: StudentProfile }) {
  const t = useTranslations();
  const ctx = useShellContext();
  const q = useScopedQuery<StudentFees>(['student-fees', s.id], `/fees/students/${s.id}`);
  const heads = useScopedQuery<Array<{ id: string; name: string; kind: string }>>(['fee-heads'], can(ctx.data, 'fees.concession.request') ? '/fees/heads' : null);
  const [open, setOpen] = useState(false);
  const [c, setC] = useState({ type: 'sibling', mode: 'percent', value: '10', headId: '', reason: '' });
  const request = useAction(() => ({ path: '/fees/concessions', method: 'POST', body: { studentId: s.id, type: c.type, mode: c.mode, value: c.mode === 'percent' ? Math.round(Number(c.value) * 100) : toPaise(c.value), headIds: c.headId ? [c.headId] : [], reason: c.reason } }), {
    success: t('fees.concessionRequested'),
    onSuccess: () => setOpen(false),
  });
  const f = q.data;
  return (
    <Card>
      <CardHeader
        title={t('nav.fees')}
        action={
          <span className="flex gap-1">
            {can(ctx.data, 'fees.collect') ? <Button size="sm" asChild><Link href={`/fees?student=${s.id}`}>{t('fees.collect')}</Link></Button> : null}
            {can(ctx.data, 'fees.pay_online') && (f?.totals.due ?? 0) > 0 ? <Button size="sm" asChild><Link href={`/pay?student=${s.id}`}>{t('fees.payOnline')}</Link></Button> : null}
            {can(ctx.data, 'fees.concession.request') ? <Button size="sm" variant="ghost" onClick={() => setOpen(true)}>{t('fees.requestConcession')}</Button> : null}
          </span>
        }
      />
      <CardBody>
        <QueryState isLoading={q.isLoading} error={q.error} skeleton={<Skeleton className="h-24" />}>
          {f ? (
            <div className="grid gap-3">
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="rounded-md bg-surface-2 p-2"><p className="text-xs text-muted">{t('fees.dueTotal')}</p><p className={`font-semibold tabular-nums ${f.totals.overdue ? 'text-danger' : ''}`}>{inr(f.totals.due)}</p></div>
                <div className="rounded-md bg-surface-2 p-2"><p className="text-xs text-muted">{t('fees.paidTotal')}</p><p className="font-semibold tabular-nums">{inr(f.totals.paid)}</p></div>
                <div className="rounded-md bg-surface-2 p-2"><p className="text-xs text-muted">{t('fees.concessionTotal')}</p><p className="font-semibold tabular-nums">{inr(f.totals.concession)}</p></div>
              </div>
              <ul className="grid gap-1 text-sm">
                {f.invoices.map((i) => (
                  <li key={i.id} className="flex items-center justify-between gap-2">
                    <span>{`${i.title} · ${ddmmyyyy(i.dueOn)}`}</span>
                    <span className="flex items-center gap-2"><Badge tone={i.status === 'paid' ? 'good' : i.status === 'overdue' ? 'bad' : i.status === 'partially_paid' ? 'warn' : 'neutral'}>{t(`fees.statuses.${i.status}`)}</Badge><span className="tabular-nums">{inr(i.total)}</span></span>
                  </li>
                ))}
              </ul>
              {f.payments.length ? (
                <ul className="grid gap-1 border-t border-border pt-2 text-sm">
                  {f.payments.slice(0, 5).map((pay) => (
                    <li key={pay.id} className="flex justify-between gap-2">
                      {pay.receipt ? <Link className="font-mono text-xs text-brand hover:underline" href={can(ctx.data, 'fees.collect') ? `/fees/receipts/${pay.receipt.id}` : `/r/${pay.receipt.verifyToken}`}>{pay.receipt.number}</Link> : <span />}
                      <span className="tabular-nums">{`${t(`fees.modes.${pay.mode as 'cash'}`)} · ${inr(pay.amount)}`}</span>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}
        </QueryState>
      </CardBody>
      <Dialog open={open} onOpenChange={setOpen} title={t('fees.requestConcession')} description={t('fees.concessionHelp')} closeLabel={t('common.close')} footer={<Button onClick={() => request.mutate()} loading={request.isPending} disabled={c.reason.trim().length < 3}>{t('notices.send')}</Button>}>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('school.type')}>
            <Select value={c.type} onChange={(e) => setC({ ...c, type: e.target.value })}>
              {(['sibling', 'staff_ward', 'merit', 'need_based', 'custom'] as const).map((k) => <option key={k} value={k}>{t(`fees.concessionTypes.${k}`)}</option>)}
            </Select>
          </Field>
          <Field label={t('fees.concessionMode')}>
            <Select value={c.mode} onChange={(e) => setC({ ...c, mode: e.target.value })}>
              <option value="percent">{t('fees.percent')}</option>
              <option value="fixed">{t('fees.fixedPerInstallment')}</option>
            </Select>
          </Field>
          <Field label={c.mode === 'percent' ? t('fees.percentValue') : t('fees.amount')}><Input inputMode="decimal" value={c.value} onChange={(e) => setC({ ...c, value: e.target.value })} /></Field>
          <Field label={t('fees.onHead')}>
            <Select value={c.headId} onChange={(e) => setC({ ...c, headId: e.target.value })}>
              <option value="">{t('fees.allHeads')}</option>
              {(heads.data ?? []).filter((h) => h.kind !== 'fine').map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}
            </Select>
          </Field>
          <Field label={t('students.reason')} className="sm:col-span-2"><Textarea value={c.reason} onChange={(e) => setC({ ...c, reason: e.target.value })} /></Field>
        </div>
      </Dialog>
    </Card>
  );
}

/** FR-CRT-01 issue certificates from the profile. */
function CertificatesCard({ s }: { s: StudentProfile }) {
  const t = useTranslations();
  const router = useRouter();
  const list = useScopedQuery<Array<{ id: string; type: string; serialNo: string; issuedAt: string }>>(['certificates', s.id], `/certificates?studentId=${s.id}`);
  const issue = useAction((type: string) => ({ path: '/certificates', method: 'POST', body: { studentId: s.id, type, fields: type === 'transfer' || type === 'character' ? { conduct: 'Good' } : {} } }), {
    invalidate: ['certificates'],
    onSuccess: (r) => router.push(`/certificates/${(r as { id: string }).id}`),
  });
  return (
    <Card>
      <CardHeader title={t('certificates.title')} />
      <CardBody className="grid gap-3">
        <div className="flex flex-wrap gap-2">
          {(['bonafide', 'character', 'fee', 'transfer'] as const).map((type) => (
            <Button key={type} size="sm" variant="secondary" disabled={type === 'transfer' && s.status !== 'left'} loading={issue.isPending && issue.variables === type} onClick={() => issue.mutate(type)}>{t(`certificates.titles.${type}`)}</Button>
          ))}
        </div>
        <ul className="grid gap-1 text-sm">
          {(list.data ?? []).map((c) => <li key={c.id} className="flex justify-between"><Link className="text-brand hover:underline" href={`/certificates/${c.id}`}>{t(`certificates.titles.${c.type as 'bonafide'}`)}</Link><span className="font-mono text-xs text-muted">{c.serialNo}</span></li>)}
        </ul>
      </CardBody>
    </Card>
  );
}
