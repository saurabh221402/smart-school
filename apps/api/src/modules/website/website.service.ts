import { Injectable } from '@nestjs/common';
import { isoDate, todayIn, zMobile, type zEnquiry, type zWebsiteUpdate } from '@smartschool/contracts';
import { enqueueMessages, openAction, type Tx } from '@smartschool/db';
import type { z } from 'zod';
import { AuditService } from '../../common/audit/audit.service';
import { requireBranch } from '../../common/auth/principal.decorator';
import type { Principal } from '../../common/context/request-context';
import { Db } from '../../common/db/db.service';
import { AppError, notFound } from '../../common/errors/app-error';

const slugify = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'school';

/** FR-WEB-01/02 (basic, R1): public site built from school data; enquiries feed admissions. */
@Injectable()
export class WebsiteService {
  constructor(private readonly db: Db, private readonly audit: AuditService) {}

  async mySite(p: Principal) {
    const tx = this.db.tx;
    const branchId = requireBranch(p);
    const existing = await tx.websiteSite.findUnique({ where: { branchId } });
    if (existing) return existing;
    const [org, branch] = await Promise.all([tx.organization.findUniqueOrThrow({ where: { id: p.organizationId } }), tx.branch.findUniqueOrThrow({ where: { id: branchId } })]);
    let slug = slugify(`${org.name.replace(/\(.*?\)/g, '')} ${branch.code}`);
    const taken = await this.db.run({ kind: 'platform' }, (ptx) => ptx.websiteSite.findUnique({ where: { slug } }));
    if (taken) slug = `${slug}-${branchId.slice(-4)}`;
    return tx.websiteSite.create({ data: { organizationId: p.organizationId, branchId, slug, tagline: null } });
  }

  async update(p: Principal, input: z.infer<typeof zWebsiteUpdate>) {
    const tx = this.db.tx;
    const site = await this.mySite(p);
    if (input.slug && input.slug !== site.slug) {
      const taken = await this.db.run({ kind: 'platform' }, (ptx) => ptx.websiteSite.findUnique({ where: { slug: input.slug } }));
      if (taken) throw new AppError('CONFLICT', { field: 'slug' });
    }
    const after = await tx.websiteSite.update({
      where: { id: site.id },
      data: {
        ...input,
        contactEmail: input.contactEmail === '' ? null : input.contactEmail,
        mapUrl: input.mapUrl === '' ? null : input.mapUrl,
        ...(input.published && !site.published ? { publishedAt: new Date() } : {}),
      },
    });
    await this.audit.record({ action: 'website.update', entityType: 'website_site', entityId: site.id, before: site, after });
    return after;
  }

  /** Public, published sites only. Platform context: a token-free read of one site. */
  async publicSite(slug: string) {
    return this.db.run({ kind: 'platform' }, async (tx) => {
      const site = await tx.websiteSite.findFirst({ where: { slug, published: true } });
      if (!site) throw new AppError('NOT_FOUND');
      const [org, branch, events, holidays] = await Promise.all([
        tx.organization.findUniqueOrThrow({ where: { id: site.organizationId }, select: { name: true, archivedAt: true } }),
        tx.branch.findUniqueOrThrow({ where: { id: site.branchId }, select: { name: true, board: true, address: true, phone: true, email: true, archivedAt: true } }),
        tx.calendarEvent.findMany({ where: { branchId: site.branchId, endsOn: { gte: todayIn() } }, orderBy: { startsOn: 'asc' }, take: 6 }),
        tx.holiday.findMany({ where: { branchId: site.branchId, date: { gte: todayIn() }, type: 'holiday' }, orderBy: { date: 'asc' }, take: 4 }),
      ]);
      if (org.archivedAt || branch.archivedAt) throw new AppError('NOT_FOUND');
      return {
        slug: site.slug,
        school: org.name,
        branch: branch.name,
        board: branch.board,
        address: branch.address,
        phone: branch.phone,
        email: site.contactEmail ?? branch.email,
        brandColor: site.brandColor,
        tagline: site.tagline,
        about: site.about,
        principalMessage: site.principalMessage,
        facilities: site.facilities,
        admissionInfo: site.admissionInfo,
        feeInfo: site.feeInfo,
        mapUrl: site.mapUrl,
        events: events.map((e) => ({ title: e.title, type: e.type, startsOn: isoDate(e.startsOn), endsOn: isoDate(e.endsOn) })),
        holidays: holidays.map((h) => ({ name: h.name, date: isoDate(h.date) })),
        updatedAt: site.updatedAt,
      };
    });
  }

  async slugForDomain(host: string) {
    return this.db.run({ kind: 'platform' }, async (tx) => {
      const site = await tx.websiteSite.findFirst({ where: { customDomain: host.toLowerCase(), published: true }, select: { slug: true } });
      if (!site) throw new AppError('NOT_FOUND');
      return site;
    });
  }

  /**
   * On-demand TLS gate for the reverse proxy (Caddy `ask`): certificates only for the app hosts,
   * published school subdomains and verified custom domains, so nobody can make us mint arbitrary certs.
   */
  async tlsAllowed(domain: string, root: string | undefined): Promise<boolean> {
    const d = domain.toLowerCase().replace(/\.$/, '');
    if (!/^[a-z0-9.-]{3,253}$/.test(d)) return false;
    const r = root?.toLowerCase();
    if (r && (d === r || d === `app.${r}` || d === `www.${r}`)) return true;
    return this.db.run({ kind: 'platform' }, async (tx) => {
      if (r && d.endsWith(`.${r}`)) {
        const slug = d.slice(0, -(r.length + 1));
        return !!(await tx.websiteSite.findFirst({ where: { slug, published: true }, select: { id: true } }));
      }
      return !!(await tx.websiteSite.findFirst({ where: { customDomain: d, published: true }, select: { id: true } }));
    });
  }

  /** FR-WEB-02 / FR-ADM-01: website enquiry → instant WhatsApp acknowledgement + admin inbox. */
  async publicEnquiry(slug: string, input: z.infer<typeof zEnquiry>) {
    if (input.website) return { ok: true }; // honeypot: silently drop bots
    const mobile = zMobile.safeParse(input.mobile);
    if (!mobile.success) throw new AppError('VALIDATION_FAILED', { fields: [{ path: 'mobile', message: 'errors.invalidMobile' }] });
    return this.db.run({ kind: 'platform' }, async (tx) => {
      const site = await tx.websiteSite.findFirst({ where: { slug, published: true } });
      if (!site) throw new AppError('NOT_FOUND');
      await this.createEnquiry(tx, site.organizationId, site.branchId, { ...input, mobile: mobile.data, source: input.source ?? 'website' });
      return { ok: true };
    });
  }

  async createEnquiry(tx: Tx, organizationId: string, branchId: string, input: Omit<z.infer<typeof zEnquiry>, 'website'>) {
    const org = await tx.organization.findUniqueOrThrow({ where: { id: organizationId }, select: { name: true } });
    const enquiry = await tx.enquiry.create({
      data: { organizationId, branchId, childName: input.childName, classSought: input.classSought, guardianName: input.guardianName, mobile: input.mobile, email: input.email ?? null, message: input.message ?? null, wantsVisit: input.wantsVisit, source: input.source },
    });
    await enqueueMessages(tx, {
      organizationId, branchId, templateKey: 'enquiry_ack',
      params: { name: input.guardianName.split(' ')[0] ?? '', school: org.name, child: input.childName, cls: input.classSought },
      recipients: [{ key: enquiry.id, mobile: input.mobile, email: input.email ?? null, language: 'en' }],
      idempotencyPrefix: `enquiry:${enquiry.id}`,
    });
    await openAction(tx, {
      organizationId, branchId, type: 'enquiry', entityType: 'enquiry', entityId: enquiry.id, dedupeKey: `enquiry:${enquiry.id}`, assigneeRole: 'branch_admin',
      payload: { child: input.childName, cls: input.classSought, guardian: input.guardianName, visit: input.wantsVisit },
    });
    await tx.auditLog.create({ data: { organizationId, branchId, action: 'enquiry.create', entityType: 'enquiry', entityId: enquiry.id, after: { source: input.source, classSought: input.classSought } } });
    return enquiry;
  }

  // ───────────── admin: enquiries ─────────────

  async enquiries(p: Principal, stage?: string) {
    return this.db.tx.enquiry.findMany({
      where: { branchId: { in: p.branchId ? [p.branchId] : p.allowedBranchIds }, ...(stage && stage !== 'all' ? { stage: stage as 'enquiry' } : {}) },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
  }

  async addEnquiry(p: Principal, input: z.infer<typeof zEnquiry>) {
    const mobile = zMobile.safeParse(input.mobile);
    if (!mobile.success) throw new AppError('VALIDATION_FAILED', { fields: [{ path: 'mobile', message: 'errors.invalidMobile' }] });
    return this.createEnquiry(this.db.tx, p.organizationId, requireBranch(p), { ...input, mobile: mobile.data });
  }

  async setStage(p: Principal, id: string, stage: string) {
    const tx = this.db.tx;
    const e = await tx.enquiry.findFirst({ where: { id, branchId: { in: p.branchId ? [p.branchId] : p.allowedBranchIds } } });
    if (!e) throw notFound('enquiry');
    const after = await tx.enquiry.update({ where: { id }, data: { stage: stage as 'enquiry' } });
    await this.audit.record({ action: 'enquiry.stage', entityType: 'enquiry', entityId: id, before: { stage: e.stage }, after: { stage } });
    return after;
  }
}
