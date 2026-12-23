import { createHash } from 'node:crypto';
import { resolveSetting, todayIn } from '@smartschool/contracts';
import { type PrismaClient, settingLayers, termResults, withContext } from '@smartschool/db';
import type { FileStore } from '@smartschool/providers';
import type { PdfRenderer } from './pdf';
import { reportCardHtml } from './template';
import type { Language } from '@smartschool/contracts';

const ddmmyyyy = (d: Date) => d.toISOString().slice(0, 10).split('-').reverse().join('-');

/**
 * Generates one PDF per active student of a section for a term (FR-EXM-05): computes results,
 * renders HTML, prints with Chromium, stores the file and upserts the report card. Progress is
 * written to the run so the principal's screen can follow it. Published classes are never
 * regenerated (the API refuses, and this re-checks).
 */
export async function generateReportCards(prisma: PrismaClient, files: FileStore, runId: string, makeRenderer: () => Promise<PdfRenderer>): Promise<{ done: number }> {
  const run = await withContext(prisma, { kind: 'platform' }, (tx) => tx.reportCardRun.findUnique({ where: { id: runId } }));
  if (!run || run.status === 'done') return { done: run?.done ?? 0 };
  const ctx = { kind: 'tenant' as const, organizationId: run.organizationId, branchId: run.branchId };
  await withContext(prisma, ctx, (tx) => tx.reportCardRun.update({ where: { id: runId }, data: { status: 'running', startedAt: new Date(), error: null, done: 0 } }));
  let renderer: PdfRenderer | null = null;
  try {
    const prep = await withContext(prisma, ctx, async (tx) => {
      const section = await tx.section.findUniqueOrThrow({ where: { id: run.sectionId } });
      const published = await tx.resultPublication.findFirst({ where: { termId: run.termId, classId: section.classId, unpublishedAt: null } });
      if (published) throw new Error('results_published');
      const results = await termResults(tx, { termId: run.termId, classId: section.classId, sectionIds: [section.id] });
      const [branch, org, year, site] = await Promise.all([
        tx.branch.findUniqueOrThrow({ where: { id: run.branchId } }),
        tx.organization.findUniqueOrThrow({ where: { id: run.organizationId } }),
        tx.academicYear.findUniqueOrThrow({ where: { id: section.academicYearId } }),
        tx.websiteSite.findUnique({ where: { branchId: run.branchId } }),
      ]);
      const layers = await settingLayers(tx, run.organizationId, run.branchId);
      let logoDataUrl: string | null = null;
      if (branch.logoFileId) {
        const f = await tx.file.findUnique({ where: { id: branch.logoFileId } });
        if (f) logoDataUrl = `data:${f.mime};base64,${(await files.get(f.bucketKey)).toString('base64')}`;
      }
      const address = branch.address as { line1?: string; city?: string; state?: string } | null;
      return {
        section, results,
        card: {
          school: org.name, branch: branch.name, board: branch.board,
          address: [address?.line1, address?.city, address?.state].filter(Boolean).join(', '),
          academicYear: year.name, sectionName: section.name, logoDataUrl, brandColor: site?.brandColor ?? '#1f5fd1',
          languages: resolveSetting('general.document.languages', layers) as Array<Language>,
          generatedOn: ddmmyyyy(todayIn(branch.timezone)),
        },
      };
    });
    await withContext(prisma, ctx, (tx) => tx.reportCardRun.update({ where: { id: runId }, data: { total: prep.results.students.length } }));
    renderer = await makeRenderer();
    let done = 0;
    for (const s of prep.results.students) {
      const pdf = await renderer.pdf(reportCardHtml(prep.results, s, prep.card));
      const key = `${run.organizationId}/report-cards/${run.termId}/${s.studentId}-${Date.now()}.pdf`;
      await files.put(key, pdf, 'application/pdf');
      done++;
      await withContext(prisma, ctx, async (tx) => {
        const file = await tx.file.create({
          data: { organizationId: run.organizationId, bucketKey: key, mime: 'application/pdf', size: pdf.length, checksum: createHash('sha256').update(pdf).digest('hex'), originalName: `report-card-${s.admissionNo}.pdf`, uploadedBy: run.requestedBy, scanStatus: 'clean' },
        });
        const data = { term: prep.results.term, className: prep.results.className, section: prep.section.name, exams: prep.results.exams, ...s };
        await tx.reportCard.upsert({
          where: { termId_studentId: { termId: run.termId, studentId: s.studentId } },
          create: { organizationId: run.organizationId, branchId: run.branchId, termId: run.termId, studentId: s.studentId, sectionId: run.sectionId, fileId: file.id, data: data as object },
          update: { fileId: file.id, data: data as object, status: 'generated', generatedAt: new Date(), publishedAt: null, sectionId: run.sectionId },
        });
        if (done % 5 === 0 || done === prep.results.students.length) await tx.reportCardRun.update({ where: { id: runId }, data: { done } });
      });
    }
    await withContext(prisma, ctx, (tx) => tx.reportCardRun.update({ where: { id: runId }, data: { status: 'done', done, finishedAt: new Date() } }));
    return { done };
  } catch (err) {
    const error = err instanceof Error ? err.message.slice(0, 300) : 'error';
    await withContext(prisma, ctx, (tx) => tx.reportCardRun.update({ where: { id: runId }, data: { status: 'failed', error, finishedAt: new Date() } }));
    throw err;
  } finally {
    await renderer?.close();
  }
}
