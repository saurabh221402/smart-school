'use client';

import { Badge, Button, Card, CardBody, PageHeader, Select, Skeleton, Textarea, toast } from '@smartschool/ui';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Sparkles } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Suspense, useState } from 'react';
import { QueryState, useErrorMessage } from '@/components/query-state';
import { api } from '@/lib/api';
import { can } from '@/lib/nav';
import { useScopedQuery } from '@/lib/query';
import { useShellContext } from '@/lib/use-context';

interface Holistic {
  term: { id: string; name: string };
  blocks: string[];
  subjects: Array<{ id: string; name: string }>;
  students: Array<{ studentId: string; rollNo: number | null; name: string; grades: Record<string, string>; remarks: Record<string, string> }>;
}

export default function HolisticPage() {
  return <Suspense><View /></Suspense>;
}

function View() {
  const t = useTranslations();
  const sp = useSearchParams();
  const termId = sp.get('termId') ?? '';
  const sectionId = sp.get('sectionId') ?? '';
  const q = useScopedQuery<Holistic>(['holistic', termId, sectionId], termId && sectionId ? `/exams/terms/${termId}/holistic?sectionId=${sectionId}` : null);
  return (
    <>
      <Button asChild variant="ghost" size="sm" className="mb-2"><Link href="/marks"><ArrowLeft />{t('marks.title')}</Link></Button>
      <QueryState isLoading={q.isLoading} error={q.error} skeleton={<Skeleton className="h-96" />}>
        {q.data ? <Form key={q.dataUpdatedAt} data={q.data} termId={termId} sectionId={sectionId} /> : null}
      </QueryState>
    </>
  );
}

/** FR-EXM-04 co-scholastic grades (A/B/C) and remarks per student for one term. */
function Form({ data, termId, sectionId }: { data: Holistic; termId: string; sectionId: string }) {
  const t = useTranslations();
  const qc = useQueryClient();
  const errorMessage = useErrorMessage();
  const [grades, setGrades] = useState(() => Object.fromEntries(data.students.map((s) => [s.studentId, { ...s.grades }])));
  const [remarks, setRemarks] = useState(() => Object.fromEntries(data.students.map((s) => [s.studentId, { ...s.remarks }])));
  const [saving, setSaving] = useState(false);
  const ctx = useShellContext().data;
  const aiOn = can(ctx, 'ai.remarks') && !!ctx?.entitlements.includes('ai') && !ctx.disabledModules.includes('ai') && data.blocks.includes('teacher');
  const [drafting, setDrafting] = useState(false);
  const [aiDrafted, setAiDrafted] = useState<Set<string>>(new Set());
  // FR-EXM-08: AI fills only empty teacher remarks; nothing is saved until the teacher presses Save.
  const draft = async () => {
    setDrafting(true);
    try {
      const r = await api<{ drafts: Array<{ studentId: string; text: string }> }>('/ai/remarks', { method: 'POST', body: { termId, sectionId } });
      const next = { ...remarks };
      const filled = new Set(aiDrafted);
      for (const d of r.drafts) {
        if (next[d.studentId]?.teacher?.trim()) continue;
        next[d.studentId] = { ...next[d.studentId], teacher: d.text };
        filled.add(d.studentId);
      }
      setRemarks(next);
      setAiDrafted(filled);
      toast.success(t('aiRemarks.filled', { n: filled.size }));
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setDrafting(false);
    }
  };
  const save = async () => {
    setSaving(true);
    try {
      if (data.subjects.length) {
        await api(`/exams/terms/${termId}/co-scholastic`, { method: 'PUT', body: { sectionId, grades: data.students.flatMap((s) => data.subjects.map((sub) => ({ studentId: s.studentId, subjectId: sub.id, grade: grades[s.studentId]?.[sub.id] || null }))) } });
      }
      await api(`/exams/terms/${termId}/remarks`, { method: 'PUT', body: { sectionId, remarks: data.students.flatMap((s) => data.blocks.map((kind) => ({ studentId: s.studentId, kind, text: remarks[s.studentId]?.[kind] ?? '' }))) } });
      toast.success(t('common.saved'));
      await qc.invalidateQueries({ queryKey: ['holistic'] });
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };
  return (
    <>
      <PageHeader title={t('marks.holisticTitle')} description={data.term.name} actions={aiOn ? <Button variant="secondary" onClick={() => void draft()} loading={drafting}><Sparkles />{t('aiRemarks.draft')}</Button> : undefined} />
      {aiDrafted.size ? <p className="mb-3 rounded-md bg-warning-soft px-3 py-2 text-sm text-warning">{t('aiRemarks.review')}</p> : null}
      <div className="grid gap-3">
        {data.students.map((s) => (
          <Card key={s.studentId}>
            <CardBody className="grid gap-3 pt-4">
              <p className="font-medium">{s.rollNo ? `${s.rollNo}. ` : ''}{s.name}</p>
              {data.subjects.length ? (
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {data.subjects.map((sub) => (
                    <label key={sub.id} className="grid gap-1 text-xs text-muted">
                      {sub.name}
                      <Select value={grades[s.studentId]?.[sub.id] ?? ''} onChange={(e) => setGrades({ ...grades, [s.studentId]: { ...grades[s.studentId], [sub.id]: e.target.value } })}>
                        <option value="">{t('marks.noGrade')}</option>
                        {['A', 'B', 'C'].map((g) => <option key={g} value={g}>{g}</option>)}
                      </Select>
                    </label>
                  ))}
                </div>
              ) : null}
              {data.blocks.map((kind) => (
                <label key={kind} className="grid gap-1 text-xs text-muted">
                  <span className="flex items-center gap-2">{t(`reportCardBlocks.${kind as "teacher" | "self_assessment" | "peer_feedback"}`)}{kind === 'teacher' && aiDrafted.has(s.studentId) ? <Badge tone="warn">{t('aiRemarks.badge')}</Badge> : null}</span>
                  <Textarea rows={2} maxLength={600} value={remarks[s.studentId]?.[kind] ?? ''} onChange={(e) => setRemarks({ ...remarks, [s.studentId]: { ...remarks[s.studentId], [kind]: e.target.value } })} />
                </label>
              ))}
            </CardBody>
          </Card>
        ))}
      </div>
      <div className="sticky bottom-20 mt-4 flex justify-end rounded-lg border border-border bg-surface p-3 pr-20 shadow-sm md:bottom-4 md:pr-3">
        <Button onClick={() => void save()} loading={saving}>{t('common.save')}</Button>
      </div>
    </>
  );
}
