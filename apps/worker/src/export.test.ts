import { randomUUID } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createPrismaClient, type PrismaClient } from '@smartschool/db';
import { LocalFileStore } from '@smartschool/providers';
import JSZip from 'jszip';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { exportOrganization } from './jobs/export';

let owner: PrismaClient;
let app: PrismaClient;
const files = new LocalFileStore(mkdtempSync(path.join(tmpdir(), 'ss-exp-')), 'secret', 'http://x');
const orgId = randomUUID();
const other = randomUUID();

beforeAll(async () => {
  owner = createPrismaClient(process.env.TEST_DATABASE_URL!);
  app = createPrismaClient(process.env.TEST_DATABASE_APP_URL!);
  for (const id of [orgId, other]) {
    await owner.organization.create({ data: { id, name: `Export ${id.slice(0, 4)}` } });
    const b = await owner.branch.create({ data: { organizationId: id, code: 'E', name: 'E' } });
    await owner.student.create({ data: { organizationId: id, branchId: b.id, admissionNo: `E-${id.slice(0, 4)}`, firstName: id === orgId ? 'Mine' : 'Theirs', medicalNotesEnc: 'ENCRYPTED' } });
  }
  await files.put(`${orgId}/students/x/doc`, Buffer.from('%PDF-1.4 doc'), 'application/pdf');
  await owner.file.create({ data: { organizationId: orgId, bucketKey: `${orgId}/students/x/doc`, mime: 'application/pdf', size: 12, checksum: 'x', originalName: 'birth certificate.pdf' } });
});
afterAll(async () => {
  await owner.$disconnect();
  await app.$disconnect();
});

describe('FR-AUD-02 organization export', () => {
  it('zips only this school rows and files, without secret columns', async () => {
    const user = await owner.user.create({ data: { name: 'Owner', mobile: `+9160008${String(Math.floor(Math.random() * 1e5)).padStart(5, '0')}` } });
    const ex = await owner.dataExport.create({ data: { organizationId: orgId, requestedBy: user.id } });
    await exportOrganization(app, files, ex.id);
    const done = await owner.dataExport.findUniqueOrThrow({ where: { id: ex.id } });
    expect(done.status).toBe('done');
    const file = await owner.file.findUniqueOrThrow({ where: { id: done.fileId! } });
    const zip = await JSZip.loadAsync(await files.get(file.bucketKey));
    const students = await zip.file('data/students.csv')!.async('string');
    expect(students).toContain('Mine');
    expect(students).not.toContain('Theirs');
    expect(students).not.toContain('ENCRYPTED');
    expect(students).not.toContain('medical_notes_enc');
    expect(Object.keys(zip.files).some((n) => n.startsWith('files/') && n.endsWith('birth_certificate.pdf'))).toBe(true);
    expect(zip.file('data/outbox.csv')).toBeNull();
    expect((done.counts as Record<string, number>).students).toBe(1);
  });
});
