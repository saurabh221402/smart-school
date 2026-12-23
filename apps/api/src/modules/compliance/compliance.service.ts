import { Inject, Injectable } from '@nestjs/common';
import { enqueueMessages } from '@smartschool/db';
import type { Providers } from '@smartschool/providers';
import { AuditService } from '../../common/audit/audit.service';
import type { AuthUser, Principal } from '../../common/context/request-context';
import { Db } from '../../common/db/db.service';
import { AppError, notFound } from '../../common/errors/app-error';
import { AuthService } from '../auth/auth.service';
import { PROVIDERS } from '../providers/providers.module';

const mask = (m: string | null) => (m ? `••••••${m.slice(-4)}` : null);

/** FR-AUD-02 data export and personal data access, FR-AUD-03 breach tooling, FR-PLT-01 impersonation. */
@Injectable()
export class ComplianceService {
  constructor(private readonly db: Db, private readonly audit: AuditService, private readonly auth: AuthService, @Inject(PROVIDERS) private readonly providers: Providers) {}

  // ───────────── exports (owner) ─────────────

  async requestExport(p: Principal) {
    const tx = this.db.tx;
    const running = await tx.dataExport.findFirst({ where: { organizationId: p.organizationId, status: { in: ['queued', 'running'] } } });
    if (running) return { id: running.id, status: running.status };
    const e = await tx.dataExport.create({ data: { organizationId: p.organizationId, requestedBy: p.userId } });
    await tx.outbox.create({ data: { organizationId: p.organizationId, eventType: 'organization.export', payload: { exportId: e.id } } });
    await this.audit.record({ action: 'export.organization', entityType: 'data_export', entityId: e.id });
    return { id: e.id, status: e.status };
  }

  async exports(p: Principal) {
    const rows = await this.db.tx.dataExport.findMany({ where: { organizationId: p.organizationId }, orderBy: { createdAt: 'desc' }, take: 10 });
    return rows.map((r) => ({ id: r.id, status: r.status, counts: r.counts, error: r.error, createdAt: r.createdAt, finishedAt: r.finishedAt, ready: !!r.fileId }));
  }

  async exportUrl(p: Principal, id: string) {
    const tx = this.db.tx;
    const e = await tx.dataExport.findFirst({ where: { id, organizationId: p.organizationId } });
    if (!e?.fileId) throw notFound('export');
    const file = await tx.file.findUniqueOrThrow({ where: { id: e.fileId } });
    await this.audit.record({ action: 'export.download', entityType: 'data_export', entityId: id });
    return { url: await this.providers.files.signedUrl(file.bucketKey, 600) };
  }

  /** DPDP access: everything we hold about the signed-in person, as JSON. */
  async myData(user: AuthUser) {
    return this.db.run({ kind: 'user', userId: user.userId }, async (tx) => {
      const u = await tx.user.findUniqueOrThrow({ where: { id: user.userId } });
      const memberships = await tx.membership.findMany({ where: { userId: u.id }, include: { role: { select: { key: true } } } });
      const orgIds = [...new Set(memberships.map((m) => m.organizationId))];
      const perOrg = [];
      for (const organizationId of orgIds) {
        perOrg.push(await this.db.run({ kind: 'tenant', organizationId, userId: u.id }, async (t) => {
          const guardians = await t.guardian.findMany({ where: { userId: u.id }, include: { students: { include: { student: { select: { firstName: true, lastName: true, admissionNo: true, dob: true, status: true } } } } } });
          return { organizationId, guardianProfiles: guardians.map((g) => ({ name: g.name, mobile: g.mobile, email: g.email, occupation: g.occupation, children: g.students.map((s) => ({ ...s.student, relation: s.relation })) })) };
        }));
      }
      await this.db.run({ kind: 'platform' }, (ptx) => this.audit.record({ action: 'export.personal_data', entityType: 'user', entityId: u.id, actorUserId: u.id }, ptx));
      const consents = await tx.consent.findMany({ where: { userId: u.id } });
      return { consents: consents.map((c) => ({ purpose: c.purpose, textVersion: c.textVersion, givenAt: c.givenAt, withdrawnAt: c.withdrawnAt })), user: { name: u.name, mobile: u.mobile, email: u.email, preferredLanguage: u.preferredLanguage, createdAt: u.createdAt, lastLoginAt: u.lastLoginAt }, memberships: memberships.map((m) => ({ organizationId: m.organizationId, role: m.role.key, status: m.status })), organizations: perOrg };
    });
  }

  // ───────────── platform ─────────────

  async members(organizationId: string) {
    const rows = await this.db.tx.membership.findMany({ where: { organizationId, status: 'active' }, include: { user: true, role: true }, take: 200, orderBy: { createdAt: 'asc' } });
    return rows.filter((m) => m.role.key !== 'parent').map((m) => ({ userId: m.userId, name: m.user.name, role: m.role.key, mobile: mask(m.user.mobile), lastLoginAt: m.user.lastLoginAt }));
  }

  async impersonate(admin: AuthUser, userId: string, reason: string) {
    const tx = this.db.tx;
    const member = await tx.membership.findFirst({ where: { userId, status: 'active' } });
    if (!member) throw notFound('user');
    const res = await this.auth.impersonationResponse(userId, admin.userId);
    await this.audit.record({ action: 'platform.impersonate', entityType: 'user', entityId: userId, organizationId: member.organizationId, actorUserId: admin.userId, after: { reason } });
    return res;
  }

  /** FR-AUD-03: who is affected — counts per organization for the breach report. */
  async breachImpact(organizationIds: string[]) {
    const tx = this.db.tx;
    const orgs = await tx.organization.findMany({ where: organizationIds.length ? { id: { in: organizationIds } } : { isDemo: false }, select: { id: true, name: true, state: true } });
    const out = [];
    for (const o of orgs) {
      const [students, guardians, staff, users] = await Promise.all([
        tx.student.count({ where: { organizationId: o.id } }),
        tx.guardian.count({ where: { organizationId: o.id } }),
        tx.staff.count({ where: { organizationId: o.id } }),
        tx.membership.count({ where: { organizationId: o.id, status: 'active' } }),
      ]);
      out.push({ organizationId: o.id, name: o.name, state: o.state, students, guardians, staff, accounts: users });
    }
    return { organizations: out, totals: out.reduce((t, o) => ({ students: t.students + o.students, guardians: t.guardians + o.guardians, staff: t.staff + o.staff, accounts: t.accounts + o.accounts }), { students: 0, guardians: 0, staff: 0, accounts: 0 }) };
  }

  /** FR-AUD-03: notify the schools (data fiduciaries) through every channel, audited. */
  async breachNotify(admin: AuthUser, organizationIds: string[], summary: string) {
    if (!organizationIds.length) throw new AppError('VALIDATION_FAILED', { fields: [{ path: 'organizationIds', message: 'required' }] });
    const tx = this.db.tx;
    let queued = 0;
    for (const organizationId of organizationIds) {
      const org = await tx.organization.findUnique({ where: { id: organizationId } });
      if (!org) continue;
      const owners = await tx.membership.findMany({ where: { organizationId, status: 'active', role: { key: { in: ['owner', 'principal'] } } }, include: { user: true } });
      queued += await enqueueMessages(tx, {
        organizationId, branchId: null, templateKey: 'breach_notice', channels: ['email', 'whatsapp', 'in_app'],
        params: { school: org.name, summary: summary.slice(0, 600) },
        recipients: owners.map((o) => ({ key: o.userId, userId: o.userId, mobile: o.user.mobile, email: o.user.email, language: o.user.preferredLanguage })),
        idempotencyPrefix: `breach:${new Date().toISOString().slice(0, 13)}:${organizationId}`,
      });
      await this.audit.record({ action: 'platform.breach.notify', entityType: 'organization', entityId: organizationId, organizationId, actorUserId: admin.userId, after: { recipients: owners.length } });
    }
    return { queued };
  }
}
