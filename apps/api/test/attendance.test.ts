import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { as, buildSchool, buildWorld, isoDay, login, startApp, type School, type TestApp, type World } from './harness';

let t: TestApp;
let w: World;
let s: School;
const tok: Record<string, string> = {};
const api = (role: keyof World['members']) => as(t, tok[role]!, w.members[role].membershipId);

beforeAll(async () => {
  t = await startApp();
  w = await buildWorld(t.owner);
  for (const [k, m] of Object.entries(w.members)) tok[k] = await login(t, m);
  s = await buildSchool(t, w, tok.principal!, 6, w.members.parent.mobile);
});
afterAll(async () => t.close());

const messages = (template: string) => t.owner.message.findMany({ where: { organizationId: w.orgId, templateKey: template } });

describe('FR-ATT-01 daily attendance', () => {
  it('lists the class teacher\'s sections to mark', async () => {
    const res = await api('teacher').get('/api/v1/attendance/sections').expect(200);
    expect(res.body.sections.map((x: { sectionId: string }) => x.sectionId)).toEqual([s.sectionA]);
    expect(res.body.sections[0]).toMatchObject({ marked: false, students: 6 });
  });

  it('roster starts everyone present; saving only the exceptions keeps the payload tiny', async () => {
    const roster = await api('teacher').get(`/api/v1/attendance/sections/${s.sectionA}`).expect(200);
    expect(roster.body.students.every((x: { status: string }) => x.status === 'present')).toBe(true);
    expect(roster.body.editable).toBe(true);
    const body = { absent: [s.students[0]!.id, s.students[1]!.id], late: [s.students[2]!.id] };
    expect(Buffer.byteLength(JSON.stringify(body))).toBeLessThan(5 * 1024);
    const res = await api('teacher').put(`/api/v1/attendance/sections/${s.sectionA}`).send(body).expect(200);
    expect(res.body.counts).toMatchObject({ present: 3, absent: 2, late: 1 });
    expect(res.body.notified).toBe(2);
  });

  it('FR-ATT-03 queues absence alerts in the guardian\'s language, once', async () => {
    const alerts = await messages('absence_alert');
    expect(alerts).toHaveLength(2);
    expect(alerts.map((m) => m.language).sort()).toEqual(['en', 'hi']);
    await api('teacher').put(`/api/v1/attendance/sections/${s.sectionA}`).send({ absent: [s.students[0]!.id, s.students[1]!.id] }).expect(200);
    expect(await messages('absence_alert')).toHaveLength(2);
  });

  it('FR-ATT-03 sends a correction when an absent student is marked present within the window', async () => {
    const res = await api('teacher').put(`/api/v1/attendance/sections/${s.sectionA}`).send({ absent: [s.students[1]!.id] }).expect(200);
    expect(res.body.corrected).toBe(1);
    expect(await messages('absence_correction')).toHaveLength(1);
  });

  it('teacher cannot mark another section (404)', async () => {
    await api('teacher').put(`/api/v1/attendance/sections/${s.sectionB}`).send({}).expect(404);
  });

  it('rejects holidays and future dates', async () => {
    await api('principal').post('/api/v1/holidays').send({ date: isoDay(-2), name: 'Local holiday' }).expect(201);
    const h = await api('principal').put(`/api/v1/attendance/sections/${s.sectionA}?date=${isoDay(-2)}`).send({}).expect(422);
    expect(h.body.error.code).toBe('HOLIDAY_NO_ATTENDANCE');
    await api('principal').put(`/api/v1/attendance/sections/${s.sectionA}?date=${isoDay(3)}`).send({}).expect(400);
  });
});

describe('FR-ATT-04 edit window', () => {
  it('teachers cannot edit past days; principals can, and the edit is audited', async () => {
    const day = isoDay(-1);
    const r = await api('teacher').put(`/api/v1/attendance/sections/${s.sectionA}?date=${day}`).send({}).expect(403);
    expect(r.body.error.code).toBe('ATTENDANCE_EDIT_WINDOW_CLOSED');
    await api('principal').put(`/api/v1/attendance/sections/${s.sectionA}?date=${day}`).send({}).expect(200);
    await api('principal').put(`/api/v1/attendance/sections/${s.sectionA}?date=${day}`).send({ absent: [s.students[3]!.id] }).expect(200);
    const audit = await t.owner.auditLog.findFirst({ where: { organizationId: w.orgId, action: 'attendance.edit' } });
    expect(audit).not.toBeNull();
    const past = await messages('absence_alert');
    expect(past).toHaveLength(2); // no alerts for back-dated edits
  });
});

describe('FR-ATT-05 student leave', () => {
  let leaveId: string;
  it('parent applies for own child; it lands in the class teacher\'s inbox', async () => {
    const child = s.students[0]!.id;
    const res = await api('parent').post('/api/v1/attendance/leave-requests').send({ studentId: child, fromDate: isoDay(0), toDate: isoDay(1), reason: 'Fever' }).expect(201);
    leaveId = res.body.id;
    const inbox = await api('teacher').get('/api/v1/inbox').expect(200);
    expect(inbox.body.map((i: { type: string; entityId: string }) => `${i.type}:${i.entityId}`)).toContain(`student_leave:${leaveId}`);
    await api('parent').post('/api/v1/attendance/leave-requests').send({ studentId: s.students[1]!.id, fromDate: isoDay(0), toDate: isoDay(0), reason: 'x y z' }).expect(404);
    await api('parent').post('/api/v1/attendance/leave-requests').send({ studentId: child, fromDate: isoDay(1), toDate: isoDay(2), reason: 'Overlap' }).expect(409);
  });

  it('class teacher approves; marked days become on leave; parent is told', async () => {
    await api('teacher').post(`/api/v1/attendance/leave-requests/${leaveId}/decision`).send({ decision: 'approve' }).expect(200);
    const roster = await api('teacher').get(`/api/v1/attendance/sections/${s.sectionA}`).expect(200);
    expect(roster.body.students.find((x: { id: string }) => x.id === s.students[0]!.id).status).toBe('on_leave');
    expect(await messages('leave_approved')).toHaveLength(1);
    const inbox = await api('teacher').get('/api/v1/inbox').expect(200);
    expect(inbox.body.find((i: { entityId: string }) => i.entityId === leaveId)).toBeUndefined();
    await api('teacher').post(`/api/v1/attendance/leave-requests/${leaveId}/decision`).send({ decision: 'reject' }).expect(409);
  });
});

describe('FR-ATT-06 reports', () => {
  it('daily summary, register, student percentage and chronic absentees', async () => {
    const daily = await api('principal').get('/api/v1/attendance/reports/daily').expect(200);
    expect(daily.body).toMatchObject({ marked: 1, total: 2 });
    const reg = await api('principal').get(`/api/v1/attendance/reports/register?sectionId=${s.sectionA}&month=${isoDay().slice(0, 7)}`).expect(200);
    expect(reg.body.students.length).toBeGreaterThanOrEqual(6);
    const own = await api('parent').get(`/api/v1/attendance/students/${s.students[0]!.id}`).expect(200);
    expect(own.body.days).toBeGreaterThan(0);
    await api('parent').get(`/api/v1/attendance/students/${s.students[1]!.id}`).expect(404);
    const chronic = await api('principal').get('/api/v1/attendance/reports/chronic?threshold=100').expect(200);
    expect(chronic.body.threshold).toBe(100);
    await api('parent').get('/api/v1/attendance/reports/daily').expect(403);
  });
});

describe('FR-COM-01 notices', () => {
  it('principal sends to a section; guardians get in-app + WhatsApp; stats track reads', async () => {
    const res = await api('principal').post('/api/v1/notices').send({ title: 'PTM on Saturday', body: 'Please attend at 10 am.', targets: [{ type: 'section', id: s.sectionA }], channels: ['in_app', 'whatsapp'] }).expect(201);
    expect(res.body.recipients).toBe(6);
    const feed = await api('parent').get('/api/v1/notices/feed').expect(200);
    expect(feed.body[0]).toMatchObject({ title: 'PTM on Saturday', readAt: null });
    await api('parent').post(`/api/v1/notices/${res.body.id}/read`).expect(204);
    const stats = await api('principal').get(`/api/v1/notices/${res.body.id}`).expect(200);
    expect(stats.body.stats).toMatchObject({ recipients: 6, read: 1 });
  });

  it('teachers can only reach their own sections', async () => {
    await api('teacher').post('/api/v1/notices').send({ title: 'Homework', body: 'Chapter 3', targets: [{ type: 'section', id: s.sectionB }] }).expect(403);
    await api('teacher').post('/api/v1/notices').send({ title: 'Homework', body: 'Chapter 3', targets: [{ type: 'branch', id: w.branch1 }] }).expect(403);
    await api('teacher').post('/api/v1/notices').send({ title: 'Homework', body: 'Chapter 3', targets: [{ type: 'section', id: s.sectionA }] }).expect(201);
  });

  it('schedules a notice for later', async () => {
    const at = new Date(Date.now() + 3600_000).toISOString();
    const res = await api('principal').post('/api/v1/notices').send({ title: 'Later', body: 'Scheduled', targets: [{ type: 'branch', id: w.branch1 }], scheduledAt: at }).expect(201);
    expect(res.body.status).toBe('scheduled');
    expect(await t.owner.outbox.count({ where: { eventType: 'notice.scheduled', payload: { path: ['noticeId'], equals: res.body.id } } })).toBe(1);
  });
});

describe('FR-COM-06 emergency broadcast', () => {
  it('needs confirmation, is limited to owner/principal, and reaches guardians and staff on every channel', async () => {
    await api('principal').post('/api/v1/notices/emergency').send({ title: 'School closed', body: 'Heavy rain' }).expect(400);
    await api('teacher').post('/api/v1/notices/emergency').send({ title: 'x', body: 'yy', confirm: true }).expect(403);
    const res = await api('principal').post('/api/v1/notices/emergency').send({ title: 'School closed', body: 'Heavy rain', confirm: true }).expect(201);
    expect(res.body.recipients).toBeGreaterThan(7);
    const msgs = await messages('emergency');
    expect(msgs.every((m) => m.critical)).toBe(true);
    expect(new Set(msgs.map((m) => m.channel))).toEqual(new Set(['whatsapp', 'sms', 'in_app']));
  });
});

describe('FR-COM-05 calendar, FR-DSH-02 inbox, FR-COM-03 credits', () => {
  it('lists holidays and events together', async () => {
    await api('principal').post('/api/v1/calendar').send({ title: 'Annual day', type: 'event', startsOn: isoDay(10), endsOn: isoDay(10) }).expect(201);
    const cal = await api('parent').get(`/api/v1/calendar?from=${isoDay(-5)}&to=${isoDay(20)}`).expect(200);
    expect(cal.body.map((e: { title: string }) => e.title)).toEqual(expect.arrayContaining(['Local holiday', 'Annual day']));
  });

  it('inbox count and dismiss', async () => {
    const before = (await api('principal').get('/api/v1/inbox/count').expect(200)).body.count;
    await t.owner.actionItem.create({ data: { organizationId: w.orgId, branchId: w.branch1, assigneeRole: 'principal', type: 'test', entityType: 'x', entityId: 'y', dedupeKey: `t:${Date.now()}` } });
    const items = (await api('principal').get('/api/v1/inbox').expect(200)).body;
    expect(items.length).toBe(before + 1);
    await api('principal').post(`/api/v1/inbox/${items[0].id}/dismiss`).expect(204);
    expect((await api('principal').get('/api/v1/inbox/count').expect(200)).body.count).toBe(before);
  });

  it('shows the credit balance to the office', async () => {
    await t.owner.creditLedger.create({ data: { organizationId: w.orgId, branchId: w.branch1, delta: 500, reason: 'allowance' } });
    const res = await api('principal').get('/api/v1/credits').expect(200);
    expect(res.body).toMatchObject({ balance: 500, allowance: 500 });
    await api('teacher').get('/api/v1/credits').expect(403);
  });
});
