import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { as, buildSchool, buildWorld, login, startApp, type School, type TestApp, type World } from './harness';

let t: TestApp;
let w: World;
let s: School;
const tok: Record<string, string> = {};
const api = (role: keyof World['members']) => as(t, tok[role]!, w.members[role].membershipId);

beforeAll(async () => {
  t = await startApp();
  w = await buildWorld(t.owner);
  for (const [k, m] of Object.entries(w.members)) tok[k] = await login(t, m);
  s = await buildSchool(t, w, tok.principal!, 3);
}, 60_000);
afterAll(async () => t.close());

describe('FR-ATT-02 offline marking', () => {
  it('applies a save queued offline and drops an older one (last write wins, audited)', async () => {
    const markedOffline = new Date(Date.now() - 60_000).toISOString();
    const first = await api('teacher').put(`/api/v1/attendance/sections/${s.sectionA}`).send({ absent: [s.students[0]!.id], clientMarkedAt: markedOffline }).expect(200);
    expect(first.body.counts.absent).toBe(1);
    expect(await t.owner.auditLog.count({ where: { action: 'attendance.mark', entityId: first.body.sessionId, after: { path: ['offline'], equals: true } } })).toBe(1);
    // A newer online edit, then a stale offline save arrives: the newer one stays.
    await api('teacher').put(`/api/v1/attendance/sections/${s.sectionA}`).send({ absent: [s.students[1]!.id] }).expect(200);
    const stale = await api('teacher').put(`/api/v1/attendance/sections/${s.sectionA}`).send({ absent: [s.students[2]!.id], clientMarkedAt: new Date(Date.now() - 30_000).toISOString() }).expect(200);
    expect(stale.body.conflict).toBe(true);
    const roster = await api('teacher').get(`/api/v1/attendance/sections/${s.sectionA}`).expect(200);
    expect(roster.body.students.filter((x: { status: string }) => x.status === 'absent').map((x: { id: string }) => x.id)).toEqual([s.students[1]!.id]);
    expect(await t.owner.auditLog.count({ where: { action: 'attendance.offline_conflict' } })).toBe(1);
  });
});
