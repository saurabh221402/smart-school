import { randomUUID } from 'node:crypto';
import { reports } from '@smartschool/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { as, buildSchool, buildWorld, fakeMobile, isoDay, login, startApp, type School, type TestApp, type World } from './harness';

let t: TestApp;
let w: World;
let s: School;
const tok: Record<string, string> = {};
const api = (role: keyof World['members'], branch?: string) => as(t, tok[role]!, w.members[role].membershipId, branch);

beforeAll(async () => {
  t = await startApp();
  w = await buildWorld(t.owner);
  for (const [k, m] of Object.entries(w.members)) tok[k] = await login(t, m);
  s = await buildSchool(t, w, tok.principal!, 3, w.members.parent.mobile);
  await api('teacher').put(`/api/v1/attendance/sections/${s.sectionA}`).send({ absent: [s.students[1]!.id] }).expect(200);
  await api('accountant').post('/api/v1/fees/heads/defaults').expect(201);
  const heads = (await api('accountant').get('/api/v1/fees/heads').expect(200)).body as Array<{ id: string; code: string }>;
  const classId = (await t.owner.section.findUniqueOrThrow({ where: { id: s.sectionA } })).classId;
  const st = await api('accountant').post('/api/v1/fees/structures').send({ name: 'Fees', classIds: [classId], plan: 'custom', installments: [{ name: 'T1', dueOn: isoDay(-5), lines: [{ headId: heads.find((h) => h.code === 'TUITION')!.id, amount: 50_000 }] }] }).expect(201);
  await api('accountant').post(`/api/v1/fees/structures/${st.body.ids[0]}/assign`).send({}).expect(200);
  await api('accountant').post('/api/v1/fees/collect').set('idempotency-key', randomUUID()).send({ studentId: s.students[0]!.id, amount: 50_000, mode: 'cash' }).expect(201);
}, 60_000);
afterAll(async () => t.close());

describe('FR-DSH-01 role home screens', () => {
  it('chairman sees every branch with today\'s numbers', async () => {
    const res = await api('owner').get('/api/v1/dashboard').expect(200);
    expect(res.body.role).toBe('owner');
    expect(res.body.branches).toHaveLength(2);
    const main = res.body.branches.find((b: { id: string }) => b.id === w.branch1);
    expect(main.collectionToday.total).toBe(50_000);
    expect(main.attendance).toMatchObject({ sectionsMarked: 1, sectionsTotal: 2, absent: 1 });
    expect(main.outstanding.overdue).toBe(150_000); // 4 students in class 5 (incl. 5-B), one paid
    expect(res.body.trends).toBeDefined();
  });

  it('principal sees only the branch, with sections to watch', async () => {
    const res = await api('principal').get('/api/v1/dashboard').expect(200);
    expect(res.body.branches.map((b: { id: string }) => b.id)).toEqual([w.branch1]);
    expect(res.body.sections.length).toBe(2);
  });

  it('teacher sees only own sections and no money', async () => {
    const res = await api('teacher').get('/api/v1/dashboard').expect(200);
    expect(res.body.sections.map((x: { sectionId: string }) => x.sectionId)).toEqual([s.sectionA]);
    expect(res.body.branches[0].collectionToday).toBeNull();
  });

  it('accountant sees concessions and cheques waiting', async () => {
    const res = await api('accountant').get('/api/v1/dashboard').expect(200);
    expect(res.body.accountant).toMatchObject({ concessionsPending: 0, chequesToDeposit: 0 });
  });

  it('parent sees each child: today\'s attendance and fees due', async () => {
    const res = await api('parent').get('/api/v1/dashboard').expect(200);
    expect(res.body.children).toHaveLength(1);
    expect(res.body.children[0]).toMatchObject({ id: s.students[0]!.id, today: 'present', feeDue: 0 });
    expect(res.body.branches).toBeUndefined();
  });
});

describe('FR-RPT-03 daily metrics', () => {
  it('computes and reads back the read model', async () => {
    const { withContext } = await import('@smartschool/db');
    const appClient = (await import('@smartschool/db')).createPrismaClient(process.env.TEST_DATABASE_APP_URL!);
    const today = new Date(`${isoDay()}T00:00:00Z`);
    const written = await withContext(appClient, { kind: 'tenant', organizationId: w.orgId, branchId: w.branch1 }, (tx) => reports.computeDailyMetrics(tx, w.orgId, w.branch1, today));
    expect(written).toBeGreaterThan(5);
    const m = await t.owner.dailyMetric.findFirstOrThrow({ where: { branchId: w.branch1, key: 'collection_total', date: today } });
    expect(m.value).toBe(50_000);
    await appClient.$disconnect();
  });
});

describe('FR-WEB-01/02 school website and enquiries', () => {
  let slug: string;
  it('creates the site on first open; unpublished sites are not public', async () => {
    const site = await api('principal').get('/api/v1/website').expect(200);
    slug = site.body.slug;
    expect(slug).toMatch(/^[a-z0-9-]+$/);
    await t.http().get(`/api/v1/public/sites/${slug}`).expect(404);
    await api('teacher').get('/api/v1/website').expect(403);
  });

  it('publishes content built from school data', async () => {
    await api('principal').put('/api/v1/website').send({ published: true, tagline: 'Learning with joy', about: 'Founded in 1998.', facilities: ['Library', 'Science labs'] }).expect(200);
    const pub = await t.http().get(`/api/v1/public/sites/${slug}`).expect(200);
    expect(pub.body).toMatchObject({ tagline: 'Learning with joy', facilities: ['Library', 'Science labs'], branch: 'Main campus' });
  });

  it('on-demand TLS is allowed only for published custom domains', async () => {
    await t.http().get('/api/v1/public/tls-check?domain=evil.example.com').expect(404);
    await t.http().get('/api/v1/public/tls-check').expect(404);
    const domain = `school-${Date.now()}.example.in`;
    await t.owner.websiteSite.updateMany({ where: { slug }, data: { customDomain: domain } });
    await t.http().get(`/api/v1/public/tls-check?domain=${domain}`).expect(200);
  });

  it('an enquiry gets an instant WhatsApp acknowledgement and lands in the office inbox', async () => {
    const mobile = fakeMobile();
    await t.http().post(`/api/v1/public/sites/${slug}/enquiries`).send({ childName: 'Rohan', classSought: '3', guardianName: 'Sunil Yadav', mobile, wantsVisit: true }).expect(201);
    expect(await t.owner.enquiry.count({ where: { organizationId: w.orgId, mobile } })).toBe(1);
    expect(await t.owner.message.count({ where: { organizationId: w.orgId, templateKey: 'enquiry_ack', to: mobile } })).toBe(1);
    const list = await api('principal').get('/api/v1/enquiries').expect(200);
    expect(list.body[0]).toMatchObject({ childName: 'Rohan', source: 'website', wantsVisit: true });
    await api('principal').patch(`/api/v1/enquiries/${list.body[0].id}`).send({ stage: 'visit_scheduled' }).expect(200);
  });

  it('drops bots (honeypot) and rejects bad numbers', async () => {
    await t.http().post(`/api/v1/public/sites/${slug}/enquiries`).send({ childName: 'Bot', classSought: '1', guardianName: 'Bot Bot', mobile: '9999999999', website: 'spam' }).expect(400);
    await t.http().post(`/api/v1/public/sites/${slug}/enquiries`).send({ childName: 'Asha', classSought: '1', guardianName: 'Meera Devi', mobile: '12345' }).expect(400);
  });
});

describe('PWA push subscriptions', () => {
  it('stores a subscription for the signed-in user', async () => {
    const endpoint = `https://push.example.com/${randomUUID()}`;
    await as(t, tok.parent!).post('/api/v1/push/subscriptions').send({ endpoint, keys: { p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM', auth: 'tBHItJI5svbpez7KI4CCXg' } }).expect(204);
    expect(await t.owner.pushSubscription.count({ where: { endpoint, userId: w.members.parent.userId } })).toBe(1);
    await t.http().get('/api/v1/push/key').expect(200);
  });
});
