import { randomUUID } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { CBSE_8_POINT } from '@smartschool/contracts';
import { createPrismaClient, type PrismaClient } from '@smartschool/db';
import { LocalFileStore } from '@smartschool/providers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { generateReportCards } from './report-cards/generate';
import { chromiumPath, chromiumRenderer, type PdfRenderer } from './report-cards/pdf';

let owner: PrismaClient;
let app: PrismaClient;
const orgId = randomUUID();
const branchId = randomUUID();
const files = new LocalFileStore(mkdtempSync(path.join(tmpdir(), 'ss-rc-')), 'secret', 'http://x');
let termId: string;
let sectionId: string;
const studentIds: string[] = [];
const userId = randomUUID();

beforeAll(async () => {
  owner = createPrismaClient(process.env.TEST_DATABASE_URL!);
  app = createPrismaClient(process.env.TEST_DATABASE_APP_URL!);
  await owner.organization.create({ data: { id: orgId, name: 'Report Card School' } });
  await owner.branch.create({ data: { id: branchId, organizationId: orgId, code: 'RC', name: 'RC Main', address: { city: 'Agra' } } });
  await owner.user.create({ data: { id: userId, name: 'P', mobile: `+9160${Date.now().toString().slice(-8)}` } });
  const year = await owner.academicYear.create({ data: { organizationId: orgId, branchId, name: '2026-27', startsOn: new Date('2026-04-01'), endsOn: new Date('2027-03-31'), isCurrent: true } });
  const cls = await owner.class.create({ data: { organizationId: orgId, branchId, academicYearId: year.id, name: '6', order: 8 } });
  const section = await owner.section.create({ data: { organizationId: orgId, branchId, academicYearId: year.id, classId: cls.id, name: 'A' } });
  sectionId = section.id;
  const math = await owner.subject.create({ data: { organizationId: orgId, branchId, code: 'MATH', name: 'Mathematics', nameHi: 'गणित' } });
  const art = await owner.subject.create({ data: { organizationId: orgId, branchId, code: 'ART', name: 'Art Education', type: 'co_scholastic' } });
  await owner.classSubject.createMany({ data: [{ organizationId: orgId, classId: cls.id, subjectId: math.id }, { organizationId: orgId, classId: cls.id, subjectId: art.id }] });
  const scale = await owner.gradeScale.create({ data: { organizationId: orgId, branchId, name: 'CBSE 8-point', bands: CBSE_8_POINT as object } });
  const scheme = await owner.assessmentScheme.create({ data: { organizationId: orgId, branchId, academicYearId: year.id, name: 'S', gradeScaleId: scale.id } });
  await owner.assessmentSchemeClass.create({ data: { organizationId: orgId, schemeId: scheme.id, classId: cls.id } });
  const term = await owner.term.create({ data: { organizationId: orgId, branchId, schemeId: scheme.id, name: 'Term 1', order: 1, weightage: 100 } });
  termId = term.id;
  const exam = await owner.exam.create({ data: { organizationId: orgId, branchId, schemeId: scheme.id, termId, name: 'Half-yearly', order: 1, weightage: 100, maxMarks: 80 } });
  const es = await owner.examSubject.create({ data: { organizationId: orgId, branchId, examId: exam.id, classId: cls.id, subjectId: math.id, maxMarks: 80 } });
  for (const [i, name] of ['Aarav', 'सान्वी'].entries()) {
    const st = await owner.student.create({ data: { organizationId: orgId, branchId, admissionNo: `RC-${i}`, firstName: name } });
    studentIds.push(st.id);
    await owner.enrolment.create({ data: { organizationId: orgId, branchId, studentId: st.id, academicYearId: year.id, sectionId, rollNo: i + 1 } });
    await owner.mark.create({ data: { organizationId: orgId, branchId, examSubjectId: es.id, studentId: st.id, sectionId, value: 60 + i * 10, enteredBy: userId } });
  }
  await owner.setting.create({ data: { organizationId: orgId, branchId, scope: 'branch', key: 'general.document.languages', value: ['en', 'hi'] } });
});
afterAll(async () => {
  await owner.$disconnect();
  await app.$disconnect();
});

const newRun = () => owner.reportCardRun.create({ data: { organizationId: orgId, branchId, termId, sectionId, requestedBy: userId } });

describe('FR-EXM-05 report card generation', () => {
  it('stores one PDF per student with the computed result and finishes the run', async () => {
    const htmls: string[] = [];
    const fake = async (): Promise<PdfRenderer> => ({ pdf: async (html) => { htmls.push(html); return Buffer.from('%PDF-1.4 fake'); }, close: async () => {} });
    const run = await newRun();
    expect(await generateReportCards(app, files, run.id, fake)).toEqual({ done: 2 });
    const cards = await owner.reportCard.findMany({ where: { termId }, orderBy: { createdAt: 'asc' } });
    expect(cards).toHaveLength(2);
    expect((cards[0]!.data as { percent: number; grade: string }).percent).toBe(75);
    expect(await owner.reportCardRun.findUniqueOrThrow({ where: { id: run.id } })).toMatchObject({ status: 'done', done: 2, total: 2 });
    expect(htmls[1]).toContain('सान्वी');
    expect(htmls[0]).toContain('Mathematics');
    expect(htmls[0]).not.toContain('<script');
  });

  it('escapes names so a student name cannot inject markup', async () => {
    await owner.student.update({ where: { id: studentIds[0]! }, data: { firstName: '<img src=x onerror=alert(1)>' } });
    const htmls: string[] = [];
    const run = await newRun();
    await generateReportCards(app, files, run.id, async () => ({ pdf: async (h) => { htmls.push(h); return Buffer.from('%PDF'); }, close: async () => {} }));
    expect(htmls[0]).toContain('&lt;img src=x onerror=alert(1)&gt;');
    await owner.student.update({ where: { id: studentIds[0]! }, data: { firstName: 'Aarav' } });
  });

  it('marks the run failed when rendering breaks', async () => {
    const run = await newRun();
    await expect(generateReportCards(app, files, run.id, async () => ({ pdf: async () => { throw new Error('chromium crashed'); }, close: async () => {} }))).rejects.toThrow();
    expect(await owner.reportCardRun.findUniqueOrThrow({ where: { id: run.id } })).toMatchObject({ status: 'failed', error: 'chromium crashed' });
  });

  it.skipIf(!chromiumPath())('prints real A4 PDFs with headless Chromium', async () => {
    const run = await newRun();
    await generateReportCards(app, files, run.id, chromiumRenderer);
    const card = await owner.reportCard.findFirstOrThrow({ where: { termId, studentId: studentIds[1]! } });
    const file = await owner.file.findUniqueOrThrow({ where: { id: card.fileId! } });
    const pdf = await files.get(file.bucketKey);
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.length).toBeGreaterThan(5_000);
  }, 60_000);

  it.skipIf(!chromiumPath())('FR-EXM-05 renders 40 report cards in under 60 seconds', async () => {
    const cards: string[] = [];
    const run = await newRun();
    await generateReportCards(app, files, run.id, async () => ({ pdf: async (h) => { cards.push(h); return Buffer.from('%PDF'); }, close: async () => {} }));
    const renderer = await chromiumRenderer();
    const started = Date.now();
    try {
      for (let i = 0; i < 40; i++) await renderer.pdf(cards[i % cards.length]!);
    } finally {
      await renderer.close();
    }
    expect(Date.now() - started).toBeLessThan(60_000);
  }, 120_000);
});
