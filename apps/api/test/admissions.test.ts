import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IamService } from '../src/common/auth/iam.service';
import { as, buildSchool, buildWorld, fakeMobile, login, startApp, type School, type TestApp, type World } from './harness';

let t: TestApp;
let w: World;
let s: School;
const tok: Record<string, string> = {};
const api = (role: keyof World['members'], branch?: string) => as(t, tok[role]!, w.members[role].membershipId, branch);
let slug: string;
let enquiryId: string;
let appToken: string;
let appId: string;
const parentMobile = fakeMobile().replace('+91', '');

beforeAll(async () => {
  t = await startApp();
  w = await buildWorld(t.owner);
  for (const [k, m] of Object.entries(w.members)) tok[k] = await login(t, m);
  s = await buildSchool(t, w, tok.principal!, 1);
  await api('accountant').post('/api/v1/fees/heads/defaults').expect(201);
  slug = (await api('principal').get('/api/v1/website').expect(200)).body.slug;
  await api('principal').put('/api/v1/website').send({ published: true }).expect(200);
}, 60_000);
afterAll(async () => t.close());

describe('FR-ADM-02 pipeline', () => {
  it('is an add-on; the board groups enquiries by stage', async () => {
    await api('principal').get('/api/v1/admissions/pipeline').expect(402);
    await t.owner.branchModule.create({ data: { organizationId: w.orgId, branchId: w.branch1, moduleKey: 'admissions_crm', enabled: true, source: 'addon' } });
    t.app.get(IamService).invalidate();
    await t.http().post(`/api/v1/public/sites/${slug}/enquiries`).send({ childName: 'Kabir Rao', classSought: '6', guardianName: 'Shalini Rao', mobile: '9876500011', source: 'google' }).expect(201);
    await api('principal').post('/api/v1/enquiries').send({ childName: 'Aditi Malik', classSought: 'Nursery', guardianName: 'Rohit Malik', mobile: '9876500012', source: 'walk_in' }).expect(201);
    const board = (await api('principal').get('/api/v1/admissions/pipeline').expect(200)).body;
    expect(board.stages.map((x: { stage: string }) => x.stage)).toEqual(['enquiry', 'visit_scheduled', 'application', 'test', 'offer', 'admitted', 'lost']);
    expect(board.stages[0].items).toHaveLength(2);
    enquiryId = board.stages[0].items.find((i: { childName: string }) => i.childName === 'Kabir Rao').id;
  });

  it('drags across stages, keeps history, notes and follow-ups; lost needs a reason', async () => {
    const soon = new Date(Date.now() + 3600_000).toISOString();
    await api('principal').patch(`/api/v1/admissions/enquiries/${enquiryId}`).send({ stage: 'visit_scheduled', ownerMembershipId: w.members.principal.membershipId, nextFollowUpAt: soon }).expect(200);
    await api('principal').post(`/api/v1/admissions/enquiries/${enquiryId}/notes`).send({ kind: 'call', note: 'Parents will visit on Saturday at 10' }).expect(201);
    await api('principal').patch(`/api/v1/admissions/enquiries/${enquiryId}`).send({ stage: 'lost' }).expect(400);
    await api('principal').patch(`/api/v1/admissions/enquiries/${enquiryId}`).send({ stage: 'admitted' }).expect(400);
    const detail = (await api('principal').get(`/api/v1/admissions/enquiries/${enquiryId}`).expect(200)).body;
    expect(detail).toMatchObject({ stage: 'visit_scheduled', ownerMembershipId: w.members.principal.membershipId });
    expect(detail.events.map((e: { kind: string }) => e.kind)).toEqual(expect.arrayContaining(['created', 'stage', 'owner', 'follow_up', 'call']));
    const other = (await api('principal').get('/api/v1/admissions/pipeline').expect(200)).body.stages[0].items[0].id;
    await api('principal').patch(`/api/v1/admissions/enquiries/${other}`).send({ stage: 'lost', lostReason: 'distance' }).expect(200);
    await api('principal2', w.branch2).get(`/api/v1/admissions/enquiries/${enquiryId}`).expect(402); // other branch has no add-on
  });
});

describe('FR-ADM-03 online application and fee', () => {
  it('stays closed until switched on; then takes an application with a registration fee', async () => {
    const closed = (await t.http().get(`/api/v1/public/sites/${slug}/application-form`).expect(200)).body;
    expect(closed).toMatchObject({ open: false, classes: ['5'] });
    const body = { classSought: '5', child: { firstName: 'Ira', lastName: 'Jain', dob: '2016-05-01', gender: 'female' }, guardians: [{ name: 'Deepak Jain', relation: 'father', mobile: parentMobile }] };
    await t.http().post(`/api/v1/public/sites/${slug}/applications`).send(body).expect(403);
    await api('principal').put('/api/v1/settings/branch/admissions.onlineApplications').send({ value: true }).expect(200);
    await api('principal').put('/api/v1/settings/branch/admissions.registrationFee').send({ value: 500 }).expect(200);
    expect((await t.http().get(`/api/v1/public/sites/${slug}/application-form`).expect(200)).body).toMatchObject({ open: true, fee: 50000 });
    const key = randomUUID();
    const r = await t.http().post(`/api/v1/public/sites/${slug}/applications`).set('idempotency-key', key).send(body).expect(201);
    expect(r.body).toMatchObject({ status: 'pending_payment', fee: 50000, number: expect.stringMatching(/^APP\/MAIN\//), checkoutUrl: expect.any(String) });
    appToken = r.body.token;
    const again = await t.http().post(`/api/v1/public/sites/${slug}/applications`).set('idempotency-key', key).send(body).expect(201);
    expect(again.body.token).toBe(appToken);
    // Not paid yet: cannot be approved.
    appId = (await api('principal').get('/api/v1/admissions/applications').expect(200)).body[0].id;
    await api('principal').post(`/api/v1/admissions/applications/${appId}/approve`).send({ sectionId: s.sectionA }).expect(409);
    const orderId = new URL(r.body.checkoutUrl, 'http://x').searchParams.get('order')!;
    await t.http().post('/api/v1/webhooks/mock-gateway/simulate').send({ orderId, outcome: 'success' }).expect(200);
    await t.http().post('/api/v1/webhooks/mock-gateway/simulate').send({ orderId, outcome: 'success' }).expect(200);
    const st = (await t.http().get(`/api/v1/public/applications/${appToken}`).expect(200)).body;
    expect(st).toMatchObject({ status: 'submitted', paid: true, checkoutUrl: null, childName: 'Ira Jain' });
    expect(await t.owner.message.count({ where: { organizationId: w.orgId, templateKey: 'application_received' } })).toBe(1);
    // The enquiry was created at the application stage.
    const enq = await t.owner.enquiry.findFirstOrThrow({ where: { organizationId: w.orgId, mobile: { endsWith: parentMobile } } });
    expect(enq.stage).toBe('application');
    await t.http().get('/api/v1/public/applications/not-a-real-token-at-all-xx').expect(404);
  });

  it('approval admits the child and moves the fee into the student account with a receipt', async () => {
    const r = await api('principal').post(`/api/v1/admissions/applications/${appId}/approve`).send({ sectionId: s.sectionA }).expect(200);
    expect(r.body.receiptNumber).toMatch(/^RCPT\//);
    const student = await t.owner.student.findUniqueOrThrow({ where: { id: r.body.studentId }, include: { guardians: { include: { guardian: true } } } });
    expect(student).toMatchObject({ firstName: 'Ira', lastName: 'Jain', branchId: w.branch1 });
    expect(student.guardians[0]!.guardian.mobile).toContain(parentMobile);
    const inv = await t.owner.invoice.findFirstOrThrow({ where: { studentId: student.id, title: 'Registration fee' } });
    expect(inv).toMatchObject({ total: 50000n, balance: 0n, status: 'paid' });
    expect((await t.owner.enquiry.findFirstOrThrow({ where: { organizationId: w.orgId, mobile: { endsWith: parentMobile } } })).stage).toBe('admitted');
    await api('principal').post(`/api/v1/admissions/applications/${appId}/approve`).send({ sectionId: s.sectionA }).expect(409);
    await api('principal').post(`/api/v1/admissions/applications/${appId}/reject`).send({ comment: 'Too late' }).expect(409);
  });

  it('reports source-wise conversion and lost reasons', async () => {
    const rep = (await api('principal').get('/api/v1/admissions/report').expect(200)).body;
    const website = rep.sources.find((x: { source: string }) => x.source === 'website');
    expect(website).toMatchObject({ enquiries: 1, applications: 1, admitted: 1, conversionPct: 100 });
    expect(rep.sources.find((x: { source: string }) => x.source === 'google')).toMatchObject({ enquiries: 1, visits: 1, admitted: 0 });
    expect(rep.lostReasons).toEqual([{ reason: 'distance', count: 1 }]);
  });
});
