'use client';

import { Badge, Button, Card, CardBody, Field, Input, PageHeader, Skeleton } from '@smartschool/ui';
import { CheckCircle2, ChevronRight, Circle, CircleDashed, PartyPopper } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { useAction } from '@/lib/query';
import { SETUP_STEPS, type SetupStep, useSetupSteps } from '@/lib/setup';
import { useShellContext } from '@/lib/use-context';

/** FR-ONB-02 setup wizard: each step can be done, skipped and resumed; progress lives on the server. */
export default function SetupPage() {
  const t = useTranslations();
  const setup = useSetupSteps();
  const [selected, setSelected] = useState<SetupStep | null>(null);
  const active = selected ?? setup.current;
  const skip = useAction((step: string) => ({ path: '/settings/branch/onboarding.skippedSteps', method: 'PUT', body: { value: [...new Set([...setup.marks, `skip:${step}`])] } }), {
    invalidate: ['onboarding'],
    onSuccess: () => setSelected(null),
  });

  if (setup.loading) return <Skeleton className="h-96" />;
  const finished = !setup.current;

  return (
    <>
      <PageHeader title={t('setup.title')} description={t('setup.description')} actions={<Badge tone="brand">{t('home.stepsDone', { done: setup.completed, total: SETUP_STEPS.length })}</Badge>} />
      <div className="grid gap-5 lg:grid-cols-[18rem_1fr]">
        <ol className="grid h-fit gap-1">
          {setup.steps.map((s, i) => (
            <li key={s.key}>
              <button
                type="button"
                onClick={() => setSelected(s.key)}
                aria-current={active === s.key ? 'step' : undefined}
                className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm ${active === s.key ? 'bg-brand-soft text-brand' : 'hover:bg-surface-2'}`}
              >
                {s.done ? <CheckCircle2 className="size-5 text-success" /> : s.skipped ? <CircleDashed className="size-5 text-muted" /> : <Circle className="size-5 text-muted" />}
                <span className="flex-1 font-medium">{t('setup.stepN', { n: i + 1 })} · {t(`setup.steps.${s.key}.title`)}</span>
                {s.skipped ? <span className="text-xs text-muted">{t('setup.skipped')}</span> : null}
              </button>
            </li>
          ))}
        </ol>
        <Card>
          <CardBody className="grid gap-4 pt-5">
            {finished && !selected ? (
              <div className="grid justify-items-center gap-3 py-8 text-center">
                <PartyPopper className="size-10 text-brand" />
                <p className="text-lg font-semibold">{t('setup.allDone')}</p>
                <Button asChild><Link href="/home">{t('nav.home')}</Link></Button>
              </div>
            ) : active ? (
              <>
                <div>
                  <h2 className="text-lg font-semibold">{t(`setup.steps.${active}.title`)}</h2>
                  <p className="mt-1 text-sm text-muted">{t(`setup.steps.${active}.body`)}</p>
                </div>
                <StepAction step={active} />
                {!setup.steps.find((s) => s.key === active)?.done ? (
                  <div className="flex justify-end border-t border-border pt-3">
                    <Button variant="ghost" size="sm" onClick={() => skip.mutate(active)} loading={skip.isPending}>{t('setup.skip')}<ChevronRight /></Button>
                  </div>
                ) : <p className="flex items-center gap-2 text-sm text-success"><CheckCircle2 className="size-4" />{t('setup.stepDone')}</p>}
              </>
            ) : null}
          </CardBody>
        </Card>
      </div>
    </>
  );
}

function StepAction({ step }: { step: SetupStep }) {
  const t = useTranslations();
  const setup = useSetupSteps();
  const ctx = useShellContext();
  const y = new Date().getMonth() >= 3 ? new Date().getFullYear() : new Date().getFullYear() - 1;
  const [branch, setBranch] = useState({ phone: setup.branch?.phone ?? '', line1: setup.branch?.address?.line1 ?? '', city: setup.branch?.address?.city ?? '' });
  const saveBranch = useAction(() => ({ path: `/branches/${ctx.data?.branchId}`, method: 'PATCH', body: { phone: branch.phone || undefined, address: { line1: branch.line1 || undefined, city: branch.city || undefined } } }), { invalidate: ['branches'], success: t('settingsPage.saved') });
  const year = useAction(() => ({ path: '/academic-years', method: 'POST', body: { name: `${y}-${String(y + 1).slice(2)}`, startsOn: `${y}-04-01`, endsOn: `${y + 1}-03-31`, isCurrent: true } }), { invalidate: ['context'], success: t('settingsPage.saved') });
  const classes = useAction(() => ({ path: '/academics/classes/bulk', method: 'POST', body: { classes: ['Nursery', 'LKG', 'UKG', ...Array.from({ length: 12 }, (_, i) => String(i + 1))], sections: ['A', 'B'], seniorStreams: ['science', 'commerce'] } }), { invalidate: ['classes'], success: t('academics.created') });
  const subjects = useAction(() => ({ path: '/academics/subjects/defaults', method: 'POST' }), { invalidate: ['subjects'], success: t('academics.created') });
  const parents = useAction(() => ({ path: '/students/invite-parents', method: 'POST' }), {
    onSuccess: (r) => {
      const res = r as { queued: number };
      markDone.mutate();
      void res;
    },
    success: t('setup.parentsQueued'),
  });
  const markDone = useAction(() => ({ path: '/settings/branch/onboarding.skippedSteps', method: 'PUT', body: { value: [...new Set([...setup.marks.filter((m) => m !== 'skip:parents'), 'done:parents'])] } }), { invalidate: ['onboarding'] });

  switch (step) {
    case 'branch':
      return (
        <form className="grid gap-3 sm:grid-cols-3" onSubmit={(e) => { e.preventDefault(); saveBranch.mutate(); }}>
          <Field label={t('setup.phone')}><Input type="tel" value={branch.phone} onChange={(e) => setBranch({ ...branch, phone: e.target.value })} /></Field>
          <Field label={t('students.addressLine')}><Input value={branch.line1} onChange={(e) => setBranch({ ...branch, line1: e.target.value })} /></Field>
          <Field label={t('students.city')}><Input value={branch.city} onChange={(e) => setBranch({ ...branch, city: e.target.value })} /></Field>
          <div className="sm:col-span-3"><Button type="submit" loading={saveBranch.isPending}>{t('common.save')}</Button></div>
        </form>
      );
    case 'year':
      return <div className="flex flex-wrap gap-2"><Button onClick={() => year.mutate()} loading={year.isPending}>{t('setup.createYear', { name: `${y}-${String(y + 1).slice(2)}` })}</Button><Button asChild variant="secondary"><Link href="/settings/school#years">{t('setup.otherYear')}</Link></Button></div>;
    case 'classes':
      return <div className="flex flex-wrap gap-2"><Button onClick={() => classes.mutate()} loading={classes.isPending} disabled={!ctx.data?.currentAcademicYear}>{t('setup.createClasses')}</Button><Button asChild variant="secondary"><Link href="/academics">{t('setup.customise')}</Link></Button></div>;
    case 'subjects':
      return <div className="flex flex-wrap gap-2"><Button onClick={() => subjects.mutate()} loading={subjects.isPending}>{t('academics.addCbseSubjects')}</Button><Button asChild variant="secondary"><Link href="/academics">{t('setup.customise')}</Link></Button></div>;
    case 'staff':
      return <div className="flex flex-wrap gap-2"><Button asChild><Link href="/staff">{t('staff.add')}</Link></Button><Button asChild variant="secondary"><Link href="/imports?kind=staff">{t('setup.importExcel')}</Link></Button></div>;
    case 'students':
      return <div className="flex flex-wrap gap-2"><Button asChild><Link href="/imports">{t('setup.importExcel')}</Link></Button><Button asChild variant="secondary"><Link href="/students/new">{t('students.admit')}</Link></Button></div>;
    case 'parents':
      return <div><Button onClick={() => parents.mutate()} loading={parents.isPending}>{t('setup.sendActivation')}</Button><p className="mt-2 text-xs text-muted">{t('setup.parentsHelp')}</p></div>;
  }
}
