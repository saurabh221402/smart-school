import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { as, buildSchool, buildWorld, fakeMobile, isoDay, login, startApp, type School, type TestApp, type World } from './harness';

let t: TestApp;
let w: World;
let s: School;
const tok: Record<string, string> = {};
const api = (role: keyof World['members'], branch?: string) => as(t, tok[role]!, w.members[role].membershipId, branch);
let slug: string;
let campaignId: string;
let refCode: string;
const enquire = (body: Record<string, unknown>) => t.http().post(`/api/v1/public/sites/${slug}/enquiries`).send({ childName: 'Child One', classSought: '3', guardianName: 'Parent One', mobile: fakeMobile().replace('+91', ''), ...body });

beforeAll(async () => {
  t = await startApp();
  w = await buildWorld(t.owner);
  for (const [k, m] of Object.entries(w.members)) tok[k] = await login(t, m);
  s = await buildSchool(t, w, tok.principal!, 1, w.members.parent.mobile);
  slug = (await api('principal').get('/api/v1/website').expect(200)).body.slug;
  await api('principal').put('/api/v1/website').send({ published: true, googleBusinessUrl: 'https://g.page/r/example-school', socialLinks: ['https://www.facebook.com/exampleschool'] }).expect(200);
}, 60_000);
afterAll(async () => t.close());

describe('FR-WEB-04 listings', () => {
  it('publishes the Google Business link and social profiles with the site', async () => {
    const site = (await t.http().get(`/api/v1/public/sites/${slug}`).expect(200)).body;
    expect(site).toMatchObject({ googleBusinessUrl: 'https://g.page/r/example-school', socialLinks: ['https://www.facebook.com/exampleschool'] });
    await api('principal').put('/api/v1/website').send({ googleBusinessUrl: 'not a url' }).expect(400);
  });
});

describe('FR-WEB-03 admission campaigns', () => {
  it('runs a landing page during its dates and attributes enquiries to it', async () => {
    const c = await api('principal').post('/api/v1/website/campaigns').send({ slug: 'admissions-2027', title: 'Admissions 2027-28', headline: 'Nursery to Class 9 open', offer: 'No admission fee till 31 January', classes: ['Nursery', '1', '6'], startsOn: isoDay(-1), endsOn: isoDay(30) }).expect(201);
    campaignId = c.body.id;
    await api('principal').post('/api/v1/website/campaigns').send({ slug: 'admissions-2027', title: 'Dup', headline: 'Dup', startsOn: isoDay(), endsOn: isoDay(1) }).expect(409);
    expect((await t.http().get(`/api/v1/public/sites/${slug}/campaigns/admissions-2027`).expect(200)).body).toMatchObject({ headline: 'Nursery to Class 9 open' });
    await api('principal').post('/api/v1/website/campaigns').send({ slug: 'old', title: 'Old', headline: 'Old one', startsOn: isoDay(-30), endsOn: isoDay(-2) }).expect(201);
    await t.http().get(`/api/v1/public/sites/${slug}/campaigns/old`).expect(404);
    await enquire({ campaign: 'admissions-2027', utmSource: 'facebook', marketingOptIn: true }).expect(201);
    await enquire({ marketingOptIn: false }).expect(201);
    const list = (await api('principal').get('/api/v1/website/campaigns').expect(200)).body;
    expect(list.find((x: { id: string }) => x.id === campaignId).funnel).toEqual({ enquiries: 1, visits: 0, applications: 0, admitted: 0 });
    const e = await t.owner.enquiry.findFirstOrThrow({ where: { organizationId: w.orgId, campaignId } });
    expect(e).toMatchObject({ utmSource: 'facebook', marketingOptIn: true });
  });

  it('gives parents a referral code; referred enquiries are attributed', async () => {
    const r = (await api('parent').get('/api/v1/me/referral').expect(200)).body;
    expect(r.code).toMatch(/^[A-Z2-9]{6}$/);
    expect(r.link).toContain(`?ref=${r.code}`);
    refCode = r.code;
    expect((await api('parent').get('/api/v1/me/referral').expect(200)).body.code).toBe(refCode);
    await enquire({ ref: refCode.toLowerCase(), source: 'website' }).expect(201);
    expect((await api('parent').get('/api/v1/me/referral').expect(200)).body.referred).toBe(1);
    expect((await t.owner.enquiry.findFirstOrThrow({ where: { organizationId: w.orgId, referredByGuardianId: { not: null } } })).source).toBe('referral');
    await api('teacher').get('/api/v1/me/referral').expect(404);
  });

  it('sends WhatsApp campaigns only to opted-in contacts after the cost is confirmed', async () => {
    const body = { campaignId, message: 'Admissions for 2027-28 are open. Visit us this Saturday.' };
    const pre = (await api('principal').post('/api/v1/website/broadcasts/preview').send(body).expect(200)).body;
    expect(pre).toMatchObject({ recipients: 1, perMessage: 8, credits: 8 });
    expect(pre.skippedNoConsent).toBeGreaterThanOrEqual(1);
    const unconfirmed = await api('principal').post('/api/v1/website/broadcasts').send(body).expect(409);
    expect(unconfirmed.body.error.details).toMatchObject({ reason: 'confirm_cost', credits: 8 });
    const noCredits = await api('principal').post('/api/v1/website/broadcasts').send({ ...body, confirmCredits: 8 }).expect(409);
    expect(noCredits.body.error.details.reason).toBe('not_enough_credits');
    await t.owner.creditLedger.create({ data: { organizationId: w.orgId, branchId: w.branch1, delta: 100, reason: 'purchase' } });
    const sent = await api('principal').post('/api/v1/website/broadcasts').send({ ...body, confirmCredits: 8 }).expect(201);
    expect(sent.body).toMatchObject({ queued: 1, credits: 8 });
    const msgs = await t.owner.message.findMany({ where: { organizationId: w.orgId, templateKey: 'admission_campaign' } });
    expect(msgs).toHaveLength(1);
    expect(JSON.stringify(msgs[0]!.payload)).toContain('/c/admissions-2027?utm_source=whatsapp');
    expect(await t.owner.auditLog.count({ where: { organizationId: w.orgId, action: 'website.campaign.broadcast' } })).toBe(1);
  });
});
