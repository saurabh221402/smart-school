import { randomUUID } from 'node:crypto';
import type { MockAi, Providers } from '@smartschool/providers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IamService } from '../src/common/auth/iam.service';
import { PROVIDERS } from '../src/modules/providers/providers.module';
import { as, buildSchool, buildWorld, isoDay, login, startApp, type School, type TestApp, type World } from './harness';

let t: TestApp;
let w: World;
let s: School;
const tok: Record<string, string> = {};
const api = (role: keyof World['members'], branch?: string) => as(t, tok[role]!, w.members[role].membershipId, branch);
let ai: MockAi;
let classId: string;
let termId: string;
let subjectId: string;

beforeAll(async () => {
  t = await startApp();
  w = await buildWorld(t.owner);
  for (const [k, m] of Object.entries(w.members)) tok[k] = await login(t, m);
  s = await buildSchool(t, w, tok.principal!, 3, w.members.parent.mobile);
  ai = t.app.get<Providers>(PROVIDERS).ai as MockAi;
  // Fees with one overdue invoice, so fee questions have data.
  await api('accountant').post('/api/v1/fees/heads/defaults').expect(201);
  const heads = Object.fromEntries(((await api('accountant').get('/api/v1/fees/heads').expect(200)).body as Array<{ id: string; code: string }>).map((h) => [h.code, h.id]));
  classId = (await t.owner.section.findUniqueOrThrow({ where: { id: s.sectionA } })).classId;
  const st = await api('accountant').post('/api/v1/fees/structures').send({ name: 'Class 5', classIds: [classId], plan: 'custom', installments: [{ name: 'Term 1', dueOn: isoDay(-40), lines: [{ headId: heads.TUITION, amount: 300_000 }] }, { name: 'Term 2', dueOn: isoDay(20), lines: [{ headId: heads.TUITION, amount: 300_000 }] }] }).expect(201);
  await api('accountant').post(`/api/v1/fees/structures/${st.body.ids[0]}/assign`).send({}).expect(200);
  await api('accountant').post('/api/v1/fees/collect').set('idempotency-key', randomUUID()).send({ studentId: s.students[0]!.id, amount: 300_000, mode: 'cash' }).expect(201);
  // Exams scheme for remark drafts.
  await api('principal').post('/api/v1/academics/subjects/defaults').expect(201);
  const subj = Object.fromEntries(((await api('principal').get('/api/v1/academics/subjects').expect(200)).body as Array<{ id: string; code: string }>).map((x) => [x.code, x.id]));
  subjectId = subj.MATH!;
  await api('principal').put(`/api/v1/academics/classes/${classId}/subjects`).send({ subjects: [{ subjectId: subj.ENG }, { subjectId: subj.MATH }] }).expect(200);
  await api('principal').post('/api/v1/academics/assignments').send({ sectionId: s.sectionA, membershipId: w.members.teacher.membershipId, subjectId: subj.MATH }).expect(201);
  const scheme = await api('principal').post('/api/v1/exams/schemes').send({ preset: 'cbse_1_8', classIds: [classId] }).expect(201);
  termId = (await t.owner.term.findFirstOrThrow({ where: { schemeId: scheme.body.id }, orderBy: { order: 'asc' } })).id;
}, 90_000);
afterAll(async () => t.close());

describe('FR-AI-01 ask about school data', () => {
  it('is an add-on module', async () => {
    await api('principal').post('/api/v1/ai/ask').send({ question: 'How much fee is pending?' }).expect(402);
    await t.owner.branchModule.create({ data: { organizationId: w.orgId, branchId: w.branch1, moduleKey: 'ai', enabled: true, source: 'addon' } });
    t.app.get(IamService).invalidate();
  });

  it('answers from a scoped report tool, with the table and the filters used', async () => {
    const r = (await api('principal').post('/api/v1/ai/ask').send({ question: 'How much fee is pending for class 5?' }).expect(200)).body;
    expect(r.toolsUsed).toEqual([{ name: 'fee_outstanding', filters: 'All classes' }]);
    expect(r.tables[0]).toMatchObject({ title: 'Outstanding fees by class', columns: ['Class', 'Students with dues', 'Due (₹)', 'Overdue (₹)'] });
    expect(r.tables[0].rows[0]).toEqual(['5', 4, 21000, 9000]); // four children in class 5; one paid term 1
    expect(r.answer).toContain('school records');
    expect(r.outcome).toBe('ok');
    const usage = await t.owner.aiUsage.findFirstOrThrow({ where: { organizationId: w.orgId, purpose: 'ask' } });
    expect(usage).toMatchObject({ tools: ['fee_outstanding'], outcome: 'ok' });
  });

  it('never sends contact details to the model', async () => {
    await api('principal').post('/api/v1/ai/ask').send({ question: 'Which students are defaulters?' }).expect(200);
    const last = ai.requests.at(-1)!;
    const sent = JSON.stringify(last.messages);
    expect(sent).toContain('Fee defaulters');
    expect(sent).not.toMatch(/[6-9]\d{9}/);
  });

  it("offers only the user's tools: a teacher gets no fee reports and an honest I don't know", async () => {
    const r = (await api('teacher').post('/api/v1/ai/ask').send({ question: 'How much fee is pending?' }).expect(200)).body;
    expect(r).toMatchObject({ outcome: 'unknown', tables: [], toolsUsed: [] });
    expect(r.answer).toMatch(/don't know/i);
    const offered = ai.requests.at(-1)!.tools!.map((x) => x.name);
    expect(offered).not.toContain('fee_outstanding');
    expect(offered).toContain('attendance_today');
    await api('parent').post('/api/v1/ai/ask').send({ question: 'How much fee is pending?' }).expect(403);
  });

  it('stops at the daily limit', async () => {
    await api('principal').put('/api/v1/settings/branch/ai.dailyLimit').send({ value: 4 }).expect(200);
    await api('principal').post('/api/v1/ai/ask').send({ question: 'How many students do we have?' }).expect(200);
    const res = await api('principal').post('/api/v1/ai/ask').send({ question: 'How many students do we have?' }).expect(429);
    expect(res.body.error.details).toMatchObject({ reason: 'ai_daily_limit', limit: 4 });
    await api('principal').put('/api/v1/settings/branch/ai.dailyLimit').send({ value: 200 }).expect(200);
  });
});

describe('FR-AI-03 fee-default risk', () => {
  it('lists students likely to miss the next instalment with reasons and a suggestion', async () => {
    const r = (await api('accountant').get('/api/v1/ai/fee-risk').expect(200)).body;
    const ids = r.students.map((x: { studentId: string }) => x.studentId);
    expect(ids).not.toContain(s.students[0]!.id); // paid on time
    expect(r.students[0]).toMatchObject({ level: expect.stringMatching(/medium|high/), suggestion: expect.stringMatching(/reminder|call/), overdue: 300_000 });
    expect(r.students[0].reasons.map((x: { key: string }) => x.key)).toContain('currently_overdue');
    await api('teacher').get('/api/v1/ai/fee-risk').expect(403);
  });
});

describe('FR-EXM-08 remark drafts', () => {
  it('drafts remarks for the class teacher; nothing is saved as a remark until the teacher does', async () => {
    const r = (await api('teacher').post('/api/v1/ai/remarks').send({ termId, sectionId: s.sectionA }).expect(200)).body;
    expect(r.drafts).toHaveLength(3);
    expect(await t.owner.remark.count({ where: { termId } })).toBe(0);
    const sent = JSON.stringify(ai.requests.at(-1)!.messages);
    expect(sent).not.toContain('Parent 0'); // only first names and results go to the model
    const drafts = (await api('teacher').get(`/api/v1/ai/remarks?termId=${termId}&sectionId=${s.sectionA}`).expect(200)).body;
    expect(drafts).toHaveLength(3);
    await api('teacher').post('/api/v1/ai/remarks').send({ termId, sectionId: s.sectionB }).expect(404); // not their class
  });
});

describe('FR-AI-05 question papers', () => {
  it('drafts a paper to the blueprint, which the teacher edits and finalises', async () => {
    const d = (await api('teacher').post('/api/v1/ai/papers').send({ classId, subjectId, chapters: ['Fractions', 'Decimals'], blueprint: [{ type: 'mcq', count: 4, marks: 1 }, { type: 'short', count: 2, marks: 3 }] }).expect(201)).body;
    expect(d.content.sections.map((x: { questions: unknown[] }) => x.questions.length)).toEqual([4, 2]);
    expect(d.totalMarks).toBe(10);
    const edited = { title: 'Unit test: Fractions and Decimals', status: 'final', content: { sections: d.content.sections.map((x: { heading: string; questions: Array<{ text: string; marks: number }> }) => ({ heading: x.heading, questions: x.questions.map((q) => ({ text: `${q.text} (edited)`, marks: q.marks })) })) } };
    await api('teacher').put(`/api/v1/ai/papers/${d.id}`).send(edited).expect(200);
    const saved = (await api('teacher').get(`/api/v1/ai/papers/${d.id}`).expect(200)).body;
    expect(saved).toMatchObject({ status: 'final', aiDrafted: true, title: 'Unit test: Fractions and Decimals' });
    const other = (await api('principal').get('/api/v1/ai/papers').expect(200)).body;
    expect(other.map((x: { id: string }) => x.id)).toContain(d.id);
  });
});

describe('R4 AI analytics and drafting', () => {
  it('AI-INSIGHTS explains the analytics numbers without names, for branch-level viewers only', async () => {
    const r = (await api('principal').post('/api/v1/ai/insights').send({ language: 'en' }).expect(200)).body;
    expect(r.insights.length).toBeGreaterThan(0);
    expect(r.insights[0]).toMatchObject({ area: expect.stringMatching(/attendance|fees|admissions|results/), tone: expect.stringMatching(/good|watch|act/) });
    const req = ai.requests.at(-1)!;
    expect(req.purpose).toBe('insights');
    const sent = JSON.stringify(req.messages);
    expect(sent).toContain('series');
    expect(sent).not.toContain('teachers');
    expect(sent).not.toContain('Kid0');
    await api('teacher').post('/api/v1/ai/insights').send({}).expect(403);
  });

  it('AI-NOTICE drafts an editable notice from a brief, with contacts removed', async () => {
    const r = (await api('principal').post('/api/v1/ai/notice-draft').send({ brief: 'School closed on Friday for Holi. Call 9876543210 for queries.', language: 'en' }).expect(200)).body;
    expect(r.title).toBeTruthy();
    expect(r.body).toContain('Holi');
    expect(JSON.stringify(ai.requests.at(-1)!.messages)).not.toContain('9876543210');
    expect(await t.owner.notice.count({ where: { organizationId: w.orgId } })).toBe(0);
    await api('parent').post('/api/v1/ai/notice-draft').send({ brief: 'Holiday on Friday' }).expect(403);
  });
});
