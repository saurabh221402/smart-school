import { createHash } from 'node:crypto';
import { type PrismaClient, withContext } from '@smartschool/db';
import type { FileStore } from '@smartschool/providers';
import JSZip from 'jszip';

/** Internal tables and secret columns never exported (FR-AUD-02 with PRD 10.3 #5). */
const SKIP_TABLES = new Set(['outbox', 'sequences', 'webhook_events', 'push_subscriptions', 'data_exports', 'report_card_runs']);
const SKIP_COLUMNS = new Set(['bank_details_enc', 'medical_notes_enc', 'password_hash', 'token_hash', 'code_hash', 'keys', 'endpoint']);

const cell = (v: unknown): string => {
  if (v === null || v === undefined) return '';
  const s = v instanceof Date ? v.toISOString() : typeof v === 'object' ? JSON.stringify(v, (_k, x: unknown) => (typeof x === 'bigint' ? x.toString() : x)) : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/**
 * FR-AUD-02: every tenant table of the organization as CSV (RLS limits rows to the school) plus its
 * stored files, zipped into one private download. Secrets and internal plumbing are left out.
 */
export async function exportOrganization(prisma: PrismaClient, files: FileStore, exportId: string) {
  const ex = await withContext(prisma, { kind: 'platform' }, (tx) => tx.dataExport.findUnique({ where: { id: exportId } }));
  if (!ex || ex.status === 'done') return;
  const ctx = { kind: 'tenant' as const, organizationId: ex.organizationId };
  await withContext(prisma, ctx, (tx) => tx.dataExport.update({ where: { id: exportId }, data: { status: 'running' } }));
  try {
    const zip = new JSZip();
    const counts: Record<string, number> = {};
    const tables = await withContext(prisma, { kind: 'platform' }, (tx) =>
      tx.$queryRaw<Array<{ table_name: string }>>`
        SELECT c.table_name FROM information_schema.columns c JOIN information_schema.tables t ON t.table_name = c.table_name AND t.table_schema = c.table_schema
        WHERE c.table_schema = 'public' AND c.column_name = 'organization_id' AND t.table_type = 'BASE TABLE' ORDER BY c.table_name`,
    );
    for (const { table_name: table } of tables) {
      if (SKIP_TABLES.has(table) || !/^[a-z_]+$/.test(table)) continue;
      const rows = await withContext(prisma, ctx, (tx) => tx.$queryRawUnsafe<Array<Record<string, unknown>>>(`SELECT * FROM "${table}"`));
      counts[table] = rows.length;
      if (!rows.length) continue;
      const cols = Object.keys(rows[0]!).filter((c) => !SKIP_COLUMNS.has(c));
      zip.file(`data/${table}.csv`, `\uFEFF${[cols.join(','), ...rows.map((r) => cols.map((c) => cell(r[c])).join(','))].join('\r\n')}`);
    }
    const stored = await withContext(prisma, ctx, (tx) => tx.file.findMany({ where: { organizationId: ex.organizationId }, select: { id: true, bucketKey: true, originalName: true, mime: true } }));
    let fileCount = 0;
    for (const f of stored) {
      if (f.bucketKey.includes('/exports/')) continue;
      const bytes = await files.get(f.bucketKey).catch(() => null);
      if (!bytes) continue;
      zip.file(`files/${f.id}-${(f.originalName ?? 'file').replace(/[^\w.-]+/g, '_')}`, bytes);
      fileCount++;
    }
    counts.files = fileCount;
    zip.file('README.txt', 'smartSchool data export. data/*.csv: one file per table (UTF-8). files/: documents, report cards and receipts.\r\nEncrypted fields (bank details, medical notes) are not included; ask the school office for them.\r\n');
    const buf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 6 } });
    const key = `${ex.organizationId}/exports/${exportId}.zip`;
    await files.put(key, buf, 'application/zip');
    await withContext(prisma, ctx, async (tx) => {
      const file = await tx.file.create({ data: { organizationId: ex.organizationId, bucketKey: key, mime: 'application/zip', size: buf.length, checksum: createHash('sha256').update(buf).digest('hex'), originalName: 'smartschool-export.zip', uploadedBy: ex.requestedBy, scanStatus: 'clean' } });
      await tx.dataExport.update({ where: { id: exportId }, data: { status: 'done', fileId: file.id, counts, finishedAt: new Date() } });
    });
  } catch (err) {
    await withContext(prisma, ctx, (tx) => tx.dataExport.update({ where: { id: exportId }, data: { status: 'failed', error: err instanceof Error ? err.message.slice(0, 300) : 'error', finishedAt: new Date() } }));
    throw err;
  }
}
