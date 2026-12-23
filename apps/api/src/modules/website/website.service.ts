import { Inject, Injectable } from '@nestjs/common';
import type { Providers } from '@smartschool/providers';
import { storeUpload, type UploadedFile } from '../../common/files/uploads';
import { PROVIDERS } from '../providers/providers.module';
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
  constructor(private readonly db: Db, private readonly audit: AuditService, @Inject(PROVIDERS) private readonly providers: Providers) {}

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
        googleBusinessUrl: input.googleBusinessUrl === '' ? null : input.googleBusinessUrl,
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
      const [org, branch, events, holidays, notices, gallery, siblings] = await Promise.all([
        tx.organization.findUniqueOrThrow({ where: { id: site.organizationId }, select: { name: true, archivedAt: true } }),
        tx.branch.findUniqueOrThrow({ where: { id: site.branchId }, select: { name: true, board: true, address: true, phone: true, email: true, archivedAt: true, logoFileId: true } }),
        tx.calendarEvent.findMany({ where: { branchId: site.branchId, endsOn: { gte: todayIn() } }, orderBy: { startsOn: 'asc' }, take: 6 }),
        tx.holiday.findMany({ where: { branchId: site.branchId, date: { gte: todayIn() }, type: 'holiday' }, orderBy: { date: 'asc' }, take: 4 }),
        tx.notice.findMany({ where: { branchId: site.branchId, onWebsite: true, status: 'sent', emergency: false }, orderBy: { sentAt: 'desc' }, take: 5, select: { title: true, titleHi: true, body: true, bodyHi: true, sentAt: true } }),
        tx.file.findMany({ where: { id: { in: site.galleryFileIds } }, select: { id: true, bucketKey: true } }),
        tx.websiteSite.findMany({ where: { organizationId: site.organizationId, published: true, NOT: { id: site.id } }, select: { slug: true, branchId: true } }),
      ]);
      const siblingBranches = siblings.length ? await tx.branch.findMany({ where: { id: { in: siblings.map((x) => x.branchId) }, archivedAt: null }, select: { id: true, name: true } }) : [];
      const logo = branch.logoFileId ? await tx.file.findUnique({ where: { id: branch.logoFileId }, select: { bucketKey: true } }) : null;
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
        googleBusinessUrl: site.googleBusinessUrl,
        socialLinks: site.socialLinks,
        customDomain: site.customDomain,
        campaigns: (await tx.admissionCampaign.findMany({ where: { branchId: site.branchId, active: true, startsOn: { lte: todayIn() }, endsOn: { gte: todayIn() } }, select: { slug: true, title: true }, orderBy: { startsOn: 'desc' }, take: 3 })),
        academics: site.academics,
        resultsHighlights: site.resultsHighlights,
        logoUrl: logo ? await this.providers.files.signedUrl(logo.bucketKey, 86_400) : null,
        gallery: await Promise.all(site.galleryFileIds.map(async (id) => { const f = gallery.find((g) => g.id === id); return f ? this.providers.files.signedUrl(f.bucketKey, 86_400) : null; })).then((xs) => xs.filter((x): x is string => !!x)),
        notices: notices.map((n) => ({ title: n.title, titleHi: n.titleHi, body: n.body.slice(0, 600), bodyHi: n.bodyHi?.slice(0, 600) ?? null, date: n.sentAt ? isoDate(n.sentAt) : null })),
        otherBranches: siblings.map((x) => ({ slug: x.slug, name: siblingBranches.find((b) => b.id === x.branchId)?.name ?? '' })).filter((x) => x.name),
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

  /** FR-WEB-01 gallery: up to 24 photos (JPEG/PNG), shown on the public site. */
  async addPhoto(p: Principal, file: UploadedFile | undefined) {
    if (!file) throw new AppError('VALIDATION_FAILED', { fields: [{ path: 'file', message: 'errors.fileRequired' }] });
    const tx = this.db.tx;
    const site = await this.mySite(p);
    if (site.galleryFileIds.length >= 24) throw new AppError('VALIDATION_FAILED', { reason: 'gallery_full' });
    const stored = await storeUpload(tx, this.providers.files, p, file, 'website');
    if (stored.mime === 'application/pdf') throw new AppError('VALIDATION_FAILED', { fields: [{ path: 'file', message: 'errors.fileType' }] });
    await tx.websiteSite.update({ where: { id: site.id }, data: { galleryFileIds: [...site.galleryFileIds, stored.id] } });
    await this.audit.record({ action: 'website.gallery.add', entityType: 'website_site', entityId: site.id, after: { fileId: stored.id } });
    return this.gallery(p);
  }

  async removePhoto(p: Principal, fileId: string) {
    const tx = this.db.tx;
    const site = await this.mySite(p);
    await tx.websiteSite.update({ where: { id: site.id }, data: { galleryFileIds: site.galleryFileIds.filter((x) => x !== fileId) } });
    await this.audit.record({ action: 'website.gallery.remove', entityType: 'website_site', entityId: site.id, after: { fileId } });
    return this.gallery(p);
  }

  async gallery(p: Principal) {
    const tx = this.db.tx;
    const site = await this.mySite(p);
    const files = await tx.file.findMany({ where: { id: { in: site.galleryFileIds } } });
    return Promise.all(site.galleryFileIds.map(async (id) => { const f = files.find((x) => x.id === id); return f ? { id, url: await this.providers.files.signedUrl(f.bucketKey, 3600) } : null; })).then((xs) => xs.filter((x): x is { id: string; url: string } => !!x));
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
    // FR-WEB-03 attribution: landing page, utm source and a current parent's referral code.
    const campaign = input.campaign ? await tx.admissionCampaign.findFirst({ where: { branchId, slug: input.campaign.toLowerCase() }, select: { id: true } }) : null;
    const referrer = input.ref ? await tx.guardianReferralCode.findFirst({ where: { organizationId, code: input.ref }, select: { guardianId: true } }) : null;
    const enquiry = await tx.enquiry.create({
      data: {
        organizationId, branchId, childName: input.childName, classSought: input.classSought, guardianName: input.guardianName, mobile: input.mobile, email: input.email ?? null, message: input.message ?? null, wantsVisit: input.wantsVisit,
        source: referrer ? 'referral' : input.source, marketingOptIn: input.marketingOptIn ?? false, campaignId: campaign?.id ?? null, utmSource: input.utmSource ?? null, referredByGuardianId: referrer?.guardianId ?? null,
      },
    });
    await tx.enquiryEvent.create({ data: { organizationId, enquiryId: enquiry.id, kind: 'created', toStage: 'enquiry', note: input.source } });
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
    if (e.stage === 'admitted') throw new AppError('CONFLICT', { reason: 'already_admitted' });
    const after = await tx.enquiry.update({ where: { id }, data: { stage: stage as 'enquiry' } });
    if (stage !== e.stage) await tx.enquiryEvent.create({ data: { organizationId: e.organizationId, enquiryId: id, kind: 'stage', fromStage: e.stage, toStage: stage, by: p.membershipId } });
    await this.audit.record({ action: 'enquiry.stage', entityType: 'enquiry', entityId: id, before: { stage: e.stage }, after: { stage } });
    return after;
  }
}
