import { randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { creditCost, type EnquiryStage, isoDate, stageRank, todayIn, type zBroadcast, type zCampaign } from '@smartschool/contracts';
import { enqueueMessages } from '@smartschool/db';
import type { z } from 'zod';
import { AuditService } from '../../common/audit/audit.service';
import { requireBranch } from '../../common/auth/principal.decorator';
import type { Principal } from '../../common/context/request-context';
import { Db } from '../../common/db/db.service';
import { AppError, notFound } from '../../common/errors/app-error';
import { type Env, ENV } from '../../config/env';

const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

/** FR-WEB-03 landing pages, opt-in WhatsApp campaigns with the cost shown first, parent referral codes and funnels. */
@Injectable()
export class CampaignsService {
  constructor(private readonly db: Db, private readonly audit: AuditService, @Inject(ENV) private readonly env: Env) {}

  // ───────── landing pages ─────────

  async list(p: Principal) {
    const tx = this.db.tx;
    const branchId = requireBranch(p);
    const rows = await tx.admissionCampaign.findMany({ where: { branchId }, orderBy: { startsOn: 'desc' } });
    const enquiries = await tx.enquiry.findMany({ where: { branchId, campaignId: { in: rows.map((r) => r.id) } }, select: { campaignId: true, stage: true } });
    return rows.map((r) => {
      const mine = enquiries.filter((e) => e.campaignId === r.id);
      return {
        id: r.id, slug: r.slug, title: r.title, headline: r.headline, body: r.body, offer: r.offer, classes: r.classes, startsOn: isoDate(r.startsOn), endsOn: isoDate(r.endsOn), active: r.active,
        funnel: { enquiries: mine.length, visits: mine.filter((e) => stageRank(e.stage as EnquiryStage) >= 1).length, applications: mine.filter((e) => stageRank(e.stage as EnquiryStage) >= 2).length, admitted: mine.filter((e) => e.stage === 'admitted').length },
      };
    });
  }

  async save(p: Principal, id: string | null, input: z.infer<typeof zCampaign>) {
    const tx = this.db.tx;
    const branchId = requireBranch(p);
    const clash = await tx.admissionCampaign.findFirst({ where: { branchId, slug: input.slug, ...(id ? { NOT: { id } } : {}) } });
    if (clash) throw new AppError('CONFLICT', { field: 'slug' });
    const data = { slug: input.slug, title: input.title, headline: input.headline, body: input.body ?? null, offer: input.offer ?? null, classes: input.classes, startsOn: new Date(`${input.startsOn}T00:00:00Z`), endsOn: new Date(`${input.endsOn}T00:00:00Z`), active: input.active };
    let saved;
    if (id) {
      if (!(await tx.admissionCampaign.findFirst({ where: { id, branchId } }))) throw notFound('campaign');
      saved = await tx.admissionCampaign.update({ where: { id }, data });
    } else saved = await tx.admissionCampaign.create({ data: { organizationId: p.organizationId, branchId, ...data } });
    await this.audit.record({ action: 'website.campaign.save', entityType: 'admission_campaign', entityId: saved.id, after: input });
    return { id: saved.id };
  }

  /** Public landing page data (platform read of a published site). */
  async publicCampaign(slug: string, campaignSlug: string) {
    return this.db.run({ kind: 'platform' }, async (tx) => {
      const site = await tx.websiteSite.findFirst({ where: { slug, published: true } });
      if (!site) throw notFound();
      const c = await tx.admissionCampaign.findFirst({ where: { branchId: site.branchId, slug: campaignSlug.toLowerCase(), active: true } });
      const today = todayIn();
      if (!c || c.startsOn > today || c.endsOn < today) throw notFound();
      return { slug: c.slug, title: c.title, headline: c.headline, body: c.body, offer: c.offer, classes: c.classes, endsOn: isoDate(c.endsOn) };
    });
  }

  // ───────── WhatsApp campaigns (opt-in only, cost first) ─────────

  private async audience(p: Principal, input: z.infer<typeof zBroadcast>) {
    const tx = this.db.tx;
    const branchId = requireBranch(p);
    const since = new Date(Date.now() - input.months * 30 * 86_400_000);
    const rows = await tx.enquiry.findMany({ where: { branchId, marketingOptIn: true, stage: { in: input.stages }, createdAt: { gte: since } }, select: { id: true, mobile: true, guardianName: true } });
    // One message per number even if the family enquired twice.
    const seen = new Map<string, { id: string; mobile: string; guardianName: string }>();
    for (const r of rows) if (!seen.has(r.mobile)) seen.set(r.mobile, r);
    const recipients = [...seen.values()];
    const optedOut = await tx.enquiry.count({ where: { branchId, marketingOptIn: false, stage: { in: input.stages }, createdAt: { gte: since } } });
    const perMessage = creditCost('whatsapp', 'marketing');
    const balance = await tx.creditLedger.aggregate({ where: { branchId }, _sum: { delta: true } });
    return { recipients, optedOut, credits: recipients.length * perMessage, perMessage, balance: balance._sum.delta ?? 0 };
  }

  async preview(p: Principal, input: z.infer<typeof zBroadcast>) {
    const a = await this.audience(p, input);
    return { recipients: a.recipients.length, skippedNoConsent: a.optedOut, credits: a.credits, perMessage: a.perMessage, balance: a.balance };
  }

  /** Sends only when the caller confirms the exact credit cost previewed, and only to recorded opt-ins. */
  async send(p: Principal, input: z.infer<typeof zBroadcast>) {
    const tx = this.db.tx;
    const branchId = requireBranch(p);
    const a = await this.audience(p, input);
    if (input.confirmCredits !== a.credits) throw new AppError('CONFLICT', { reason: 'confirm_cost', credits: a.credits, recipients: a.recipients.length });
    if (!a.recipients.length) throw new AppError('VALIDATION_FAILED', { reason: 'no_recipients' });
    if (a.credits > a.balance) throw new AppError('CONFLICT', { reason: 'not_enough_credits', credits: a.credits, balance: a.balance });
    const [org, site] = await Promise.all([tx.organization.findUniqueOrThrow({ where: { id: p.organizationId }, select: { name: true } }), tx.websiteSite.findUnique({ where: { branchId } })]);
    const campaign = input.campaignId ? await tx.admissionCampaign.findFirst({ where: { id: input.campaignId, branchId } }) : null;
    if (input.campaignId && !campaign) throw notFound('campaign');
    const base = site?.customDomain ? `https://${site.customDomain}` : `${this.env.WEB_ORIGIN}/s/${site?.slug ?? ''}`;
    const link = campaign ? `${base}/c/${campaign.slug}?utm_source=whatsapp` : `${base}?utm_source=whatsapp`;
    const broadcast = await tx.campaignBroadcast.create({ data: { organizationId: p.organizationId, branchId, campaignId: campaign?.id ?? null, message: input.message, audience: { stages: input.stages, months: input.months }, recipients: a.recipients.length, credits: a.credits, sentBy: p.membershipId } });
    const queued = await enqueueMessages(tx, {
      organizationId: p.organizationId, branchId, templateKey: 'admission_campaign', channels: ['whatsapp'],
      params: { school: org.name, message: input.message, link },
      recipients: a.recipients.map((r) => ({ key: r.id, mobile: r.mobile, language: 'en' as const })), idempotencyPrefix: `campaign:${broadcast.id}`,
    });
    await this.audit.record({ action: 'website.campaign.broadcast', entityType: 'campaign_broadcast', entityId: broadcast.id, after: { recipients: a.recipients.length, credits: a.credits, campaignId: campaign?.id ?? null } });
    return { id: broadcast.id, queued, credits: a.credits };
  }

  // ───────── parent referral codes ─────────

  /** A parent's own code and link for referring families (created on first use). */
  async myReferral(p: Principal) {
    const tx = this.db.tx;
    const guardian = await tx.guardian.findFirst({ where: { organizationId: p.organizationId, userId: p.userId } });
    if (!guardian) throw notFound('guardian');
    let row = await tx.guardianReferralCode.findUnique({ where: { guardianId: guardian.id } });
    for (let i = 0; !row && i < 5; i++) {
      const code = [...randomBytes(6)].map((b) => CODE_CHARS[b % CODE_CHARS.length]).join('');
      if (!(await tx.guardianReferralCode.findFirst({ where: { organizationId: p.organizationId, code } }))) row = await tx.guardianReferralCode.create({ data: { organizationId: p.organizationId, guardianId: guardian.id, code } });
    }
    if (!row) throw new AppError('INTERNAL_ERROR');
    const child = await tx.studentGuardian.findFirst({ where: { guardianId: guardian.id, student: { status: 'active' } }, include: { student: { select: { branchId: true } } } });
    const site = child ? await tx.websiteSite.findFirst({ where: { branchId: child.student.branchId, published: true } }) : null;
    const base = site?.customDomain ? `https://${site.customDomain}` : site ? `${this.env.WEB_ORIGIN}/s/${site.slug}` : null;
    const referred = await tx.enquiry.findMany({ where: { referredByGuardianId: guardian.id }, select: { stage: true } });
    return { code: row.code, link: base ? `${base}?ref=${row.code}#admissions` : null, referred: referred.length, admitted: referred.filter((e) => e.stage === 'admitted').length };
  }
}
