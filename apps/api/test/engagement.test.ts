import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { as, buildSchool, buildWorld, login, startApp, type School, type TestApp, type World } from './harness';

let t: TestApp;
let w: World;
let s: School;
const tok: Record<string, string> = {};
const api = (role: keyof World['members'], branch?: string) => as(t, tok[role]!, w.members[role].membershipId, branch);
let conversationId: string;

beforeAll(async () => {
  t = await startApp();
  w = await buildWorld(t.owner);
  for (const [k, m] of Object.entries(w.members)) tok[k] = await login(t, m);
  s = await buildSchool(t, w, tok.principal!, 2, w.members.parent.mobile);
  await api('principal').put('/api/v1/settings/branch/communication.chatHours').send({ value: { start: '00:00', end: '23:59' } }).expect(200);
}, 60_000);
afterAll(async () => t.close());

describe('FR-COM-04 parent–teacher chat', () => {
  it('a guardian writes to the class teacher; no phone numbers; the teacher replies', async () => {
    const contacts = await api('parent').get(`/api/v1/chat/contacts/${s.students[0]!.id}`).expect(200);
    expect(contacts.body).toEqual([expect.objectContaining({ membershipId: w.members.teacher.membershipId, roles: ['class_teacher'], chatEnabled: true })]);
    expect(JSON.stringify(contacts.body)).not.toContain('+91');
    await api('parent').get(`/api/v1/chat/contacts/${s.students[1]!.id}`).expect(404);
    const c = await api('parent').post('/api/v1/chat').send({ studentId: s.students[0]!.id, teacherMembershipId: w.members.teacher.membershipId }).expect(201);
    conversationId = c.body.id;
    await api('parent').post(`/api/v1/chat/${conversationId}/messages`).send({ body: 'Is the science project due on Monday?' }).expect(201);
    const inbox = await api('teacher').get('/api/v1/chat').expect(200);
    expect(inbox.body[0]).toMatchObject({ id: conversationId, unread: 1, student: 'Kid0' });
    const thread = await api('teacher').get(`/api/v1/chat/${conversationId}`).expect(200);
    expect(thread.body.messages).toHaveLength(1);
    expect(JSON.stringify(thread.body)).not.toContain(w.members.parent.mobile);
    await api('teacher').post(`/api/v1/chat/${conversationId}/messages`).send({ body: 'Yes, Monday. Thank you!' }).expect(201);
    expect((await api('teacher').get('/api/v1/chat').expect(200)).body[0].unread).toBe(0);
    expect(await t.owner.message.count({ where: { organizationId: w.orgId, templateKey: 'chat_message', channel: 'in_app' } })).toBe(2);
  });

  it('respects chat hours and the teacher switch; others cannot read it; the principal can with a reason', async () => {
    await api('principal').put('/api/v1/settings/branch/communication.chatHours').send({ value: { start: '00:00', end: '00:01' } }).expect(200);
    const late = await api('parent').post(`/api/v1/chat/${conversationId}/messages`).send({ body: 'Hello?' }).expect(403);
    expect(late.body.error.details.reason).toBe('outside_chat_hours');
    await api('teacher').post(`/api/v1/chat/${conversationId}/messages`).send({ body: 'Teachers can still reply.' }).expect(201);
    await api('principal').put('/api/v1/settings/branch/communication.chatHours').send({ value: { start: '00:00', end: '23:59' } }).expect(200);
    await api('teacher').put('/api/v1/chat/preference').send({ enabled: false }).expect(200);
    const off = await api('parent').post(`/api/v1/chat/${conversationId}/messages`).send({ body: 'Hello?' }).expect(403);
    expect(off.body.error.details.reason).toBe('chat_disabled');
    await api('teacher').put('/api/v1/chat/preference').send({ enabled: true }).expect(200);
    await api('principal').get(`/api/v1/chat/${conversationId}`).expect(404);
    await api('principal').get(`/api/v1/chat/${conversationId}?reason=Complaint%2012%20review`).expect(200);
    expect(await t.owner.auditLog.count({ where: { action: 'chat.view', entityId: conversationId } })).toBe(1);
  });
});

describe('FR-COM-07 complaints', () => {
  it('a parent raises a ticket; the office replies (internal notes hidden) and resolves it', async () => {
    const r = await api('parent').post('/api/v1/complaints').send({ category: 'transport', subject: 'Bus late every day', description: 'Route 4 bus reaches 20 minutes late.', studentId: s.students[0]!.id }).expect(201);
    expect(r.body.number).toBe(1);
    expect(await t.owner.actionItem.count({ where: { entityId: r.body.id, type: 'ticket', status: 'open' } })).toBe(1);
    await api('teacher').get('/api/v1/complaints').expect(403);
    const list = await api('principal').get('/api/v1/complaints').expect(200);
    expect(list.body[0]).toMatchObject({ subject: 'Bus late every day', status: 'open', raisedBy: expect.any(String) });
    await api('principal').patch(`/api/v1/complaints/${r.body.id}`).send({ comment: 'Driver changed twice; checking.', internal: true }).expect(200);
    await api('principal').patch(`/api/v1/complaints/${r.body.id}`).send({ comment: 'We have spoken to the transporter.', status: 'resolved' }).expect(200);
    const mine = await api('parent').get(`/api/v1/complaints/${r.body.id}`).expect(200);
    expect(mine.body.status).toBe('resolved');
    expect(mine.body.events.map((e: { body: string | null }) => e.body)).not.toContain('Driver changed twice; checking.');
    await api('parent').patch(`/api/v1/complaints/${r.body.id}`).send({ status: 'open' }).expect(403);
    expect(await t.owner.message.count({ where: { organizationId: w.orgId, templateKey: 'ticket_update' } })).toBeGreaterThan(0);
    expect(await t.owner.actionItem.count({ where: { entityId: r.body.id, type: 'ticket', status: 'open' } })).toBe(0);
    await api('teacher').get(`/api/v1/complaints/${r.body.id}`).expect(404);
  });
});

describe('FR-CRT-02 certificate requests', () => {
  it('a parent asks; the office issues; the parent is told and sees the link', async () => {
    const r = await api('parent').post('/api/v1/certificate-requests').send({ studentId: s.students[0]!.id, type: 'bonafide', purpose: 'Passport application' }).expect(201);
    await api('parent').post('/api/v1/certificate-requests').send({ studentId: s.students[1]!.id, type: 'bonafide', purpose: 'Passport application' }).expect(404);
    const pending = await api('principal').get('/api/v1/certificate-requests').expect(200);
    expect(pending.body[0]).toMatchObject({ id: r.body.id, status: 'pending', type: 'bonafide' });
    const cert = await api('principal').post('/api/v1/certificates').send({ studentId: s.students[0]!.id, type: 'bonafide' }).expect(201);
    await api('principal').post(`/api/v1/certificate-requests/${r.body.id}/fulfil`).send({ certificateId: cert.body.id }).expect(200);
    const mine = await api('parent').get('/api/v1/certificate-requests/mine').expect(200);
    expect(mine.body[0]).toMatchObject({ status: 'approved', verifyToken: cert.body.verifyToken });
    expect(await t.owner.message.count({ where: { organizationId: w.orgId, templateKey: 'certificate_ready' } })).toBeGreaterThan(0);
  });
});

describe('FR-CRT-03 ID cards and FR-STU-07 missing data', () => {
  it('prints a section of student ID cards and staff cards', async () => {
    const r = await api('principal').get(`/api/v1/id-cards?sectionId=${s.sectionA}`).expect(200);
    expect(r.body.cards).toHaveLength(2);
    expect(r.body.cards[0]).toMatchObject({ name: 'Kid0', qr: expect.stringMatching(/^student:/) });
    await api('teacher').get(`/api/v1/id-cards?sectionId=${s.sectionA}`).expect(403);
    await api('principal').get('/api/v1/id-cards?kind=staff').expect(200);
  });

  it('lists students missing APAAR, PEN or photo and exports to Excel', async () => {
    const r = await api('principal').get('/api/v1/students/missing-data').expect(200);
    expect(r.body.missingPhoto).toBe(r.body.total);
    expect(r.body.students[0].missing).toEqual(expect.arrayContaining(['apaar', 'pen', 'photo']));
    await api('principal').get('/api/v1/students/missing-data/xlsx').expect(200).expect('content-type', /spreadsheetml/);
  });
});

describe('FR-DSH-04 digest preference', () => {
  it('a person can unsubscribe from the daily summary', async () => {
    await as(t, tok.owner!).put('/api/v1/me/preferences/digest').send({ enabled: false }).expect(200);
    expect((await as(t, tok.owner!).get('/api/v1/me/preferences').expect(200)).body).toEqual({ digest: false });
  });
});
