import { randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { financialYear, isoDate, resolveSetting, todayIn } from '@smartschool/contracts';
import { nextSequence, settingLayers, type Tx } from '@smartschool/db';
import { AuditService } from '../../common/audit/audit.service';
import { requireBranch } from '../../common/auth/principal.decorator';
import { ScopeService } from '../../common/auth/scope.service';
import type { Principal } from '../../common/context/request-context';
import { Db } from '../../common/db/db.service';
import { AppError, notFound } from '../../common/errors/app-error';
import type { Language } from '@smartschool/contracts';

const n = (v: bigint | number | null | undefined) => Number(v ?? 0);
const PREFIX = { transfer: 'TC', bonafide: 'BC', character: 'CC', fee: 'FC' } as const;
type CertType = keyof typeof PREFIX;

/**
 * FR-CRT-01 certificates with serial numbers and a verification token. Data is snapshotted at
 * issue so a reprint always matches what was issued.
 */
@Injectable()
export class CertificatesService {
  constructor(private readonly db: Db, private readonly scope: ScopeService, private readonly audit: AuditService) {}

  async issue(p: Principal, input: { studentId: string; type: CertType; language: Language; fields: Record<string, string> }) {
    const tx = this.db.tx;
    const branchId = requireBranch(p);
    const student = await tx.student.findFirst({
      where: { id: input.studentId, branchId },
      include: { enrolments: { include: { section: { include: { class: true } } }, orderBy: { createdAt: 'desc' } }, guardians: { include: { guardian: true } } },
    });
    if (!student) throw notFound('student');
    const layers = await settingLayers(tx, p.organizationId, branchId);
    const open = await tx.invoice.aggregate({ where: { studentId: student.id, status: { in: ['due', 'partially_paid', 'overdue'] } }, _sum: { balance: true } });
    if (input.type === 'transfer') {
      if (student.status !== 'left') throw new AppError('VALIDATION_FAILED', { reason: 'student_not_left' });
      if (resolveSetting('fees.tc.requireDuesCleared', layers) && n(open._sum.balance) > 0) throw new AppError('VALIDATION_FAILED', { reason: 'dues_pending', due: n(open._sum.balance) });
      const existing = await tx.certificate.findFirst({ where: { studentId: student.id, type: 'transfer', cancelledAt: null } });
      if (existing) throw new AppError('CONFLICT', { reason: 'tc_already_issued' });
    }
    const today = todayIn();
    const fy = financialYear(isoDate(today));
    const seq = await nextSequence(tx, { organizationId: p.organizationId, branchId, key: `cert:${input.type}`, period: fy });
    const branch = await tx.branch.findUniqueOrThrow({ where: { id: branchId } });
    const serialNo = `${PREFIX[input.type]}/${branch.code}/${fy}/${String(seq).padStart(4, '0')}`;
    const father = student.guardians.find((g) => g.relation === 'father')?.guardian.name ?? null;
    const mother = student.guardians.find((g) => g.relation === 'mother')?.guardian.name ?? null;
    const e = student.enrolments[0];
    const data: Record<string, unknown> = {
      studentName: [student.firstName, student.middleName, student.lastName].filter(Boolean).join(' '),
      admissionNo: student.admissionNo,
      dob: student.dob ? isoDate(student.dob) : null,
      father,
      mother,
      className: e ? `${e.section.class.name}-${e.section.name}` : null,
      admittedOn: isoDate(student.admittedOn),
      leftOn: student.leftOn ? isoDate(student.leftOn) : null,
      leftReason: student.leftReason,
      apaarId: student.apaarId,
      pen: student.pen,
      ...input.fields,
    };
    if (input.type === 'fee') Object.assign(data, await this.feeSummary(tx, student.id, input.fields.financialYear ?? fy));
    const cert = await tx.certificate.create({
      data: { organizationId: p.organizationId, branchId, studentId: student.id, type: input.type, serialNo, data: data as object, language: input.language, verifyToken: randomBytes(12).toString('base64url'), issuedBy: p.membershipId },
    });
    await this.audit.record({ action: `certificate.issue.${input.type}`, entityType: 'certificate', entityId: cert.id, after: { serialNo, studentId: student.id } });
    return this.view(tx, cert.id);
  }

  /** Fee certificate (income tax, section 80C): tuition fees paid in the financial year. */
  private async feeSummary(tx: Tx, studentId: string, fy: string) {
    const start = new Date(`${fy.slice(0, 4)}-04-01T00:00:00Z`);
    const end = new Date(`${Number(fy.slice(0, 4)) + 1}-03-31T00:00:00Z`);
    const allocations = await tx.paymentAllocation.findMany({
      where: { reversedAt: null, payment: { studentId, status: 'success', receivedOn: { gte: start, lte: end } }, invoice: {} },
      include: { invoice: { include: { lines: true } } },
    });
    const heads = await tx.feeHead.findMany({ where: { id: { in: allocations.flatMap((a) => a.invoice.lines.map((l) => l.headId).filter((x): x is string => !!x)) } } });
    let total = 0;
    let tuition = 0;
    for (const a of allocations) {
      const nets = a.invoice.lines.map((l) => ({ kind: heads.find((h) => h.id === l.headId)?.kind, net: n(l.amount) - n(l.concession) }));
      const sum = nets.reduce((s, x) => s + x.net, 0) || 1;
      total += n(a.amount);
      tuition += Math.round((n(a.amount) * nets.filter((x) => x.kind === 'tuition').reduce((s, x) => s + x.net, 0)) / sum);
    }
    return { financialYear: fy, totalPaid: total, tuitionPaid: tuition };
  }

  async list(p: Principal, studentId?: string) {
    const rows = await this.db.tx.certificate.findMany({ where: { branchId: requireBranch(p), ...(studentId ? { studentId } : {}) }, orderBy: { issuedAt: 'desc' }, take: 200 });
    return rows.map((r) => ({ id: r.id, type: r.type, serialNo: r.serialNo, issuedAt: r.issuedAt, cancelled: !!r.cancelledAt, studentName: (r.data as { studentName?: string }).studentName }));
  }

  async get(p: Principal, id: string) {
    const cert = await this.db.tx.certificate.findFirst({ where: { id } });
    if (!cert) throw notFound('certificate');
    await this.scope.assertStudent(this.db.tx, p, cert.studentId, 'students.view');
    return this.view(this.db.tx, id);
  }

  async verify(token: string) {
    const cert = await this.db.run({ kind: 'platform' }, (tx) => tx.certificate.findUnique({ where: { verifyToken: token } }));
    if (!cert) throw new AppError('NOT_FOUND');
    return this.db.run({ kind: 'platform' }, async (tx) => {
      const v = await this.view(tx, cert.id);
      return { type: v.type, serialNo: v.serialNo, issuedAt: v.issuedAt, cancelled: v.cancelled, school: v.school, studentName: (v.data as { studentName?: string }).studentName };
    });
  }

  private async view(tx: Tx, id: string) {
    const cert = await tx.certificate.findUniqueOrThrow({ where: { id } });
    const [branch, org] = await Promise.all([tx.branch.findUniqueOrThrow({ where: { id: cert.branchId } }), tx.organization.findUniqueOrThrow({ where: { id: cert.organizationId } })]);
    return {
      id: cert.id, type: cert.type, serialNo: cert.serialNo, language: cert.language, data: cert.data, verifyToken: cert.verifyToken, issuedAt: cert.issuedAt, cancelled: !!cert.cancelledAt,
      school: { name: org.name, branch: branch.name, address: branch.address, phone: branch.phone, board: branch.board },
    };
  }
}
