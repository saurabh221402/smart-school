import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IamService } from '../src/common/auth/iam.service';
import { as, buildSchool, buildWorld, fakeMobile, isoDay, login, startApp, type Member, type School, type TestApp, type World } from './harness';

let t: TestApp;
let w: World;
let s: School;
const tok: Record<string, string> = {};
const api = (role: keyof World['members'], branch?: string) => as(t, tok[role]!, w.members[role].membershipId, branch);
let attendant: Member;
let attendantApi: ReturnType<typeof as>;
let vehicleId: string;
let routeId: string;
let stops: Array<{ id: string; name: string }>;
let tripId: string;

/** A "staff" role member (bus attendant) with the same test password. */
async function makeAttendant(): Promise<Member> {
  const ref = await t.owner.user.findUniqueOrThrow({ where: { id: w.members.teacher.userId } });
  const role = await t.owner.role.findFirstOrThrow({ where: { organizationId: null, key: 'staff' } });
  const mobile = fakeMobile();
  const email = `attendant.${randomUUID().slice(0, 8)}@test.smartschool.in`;
  const user = await t.owner.user.create({ data: { name: 'Test attendant', mobile, email, passwordHash: ref.passwordHash } });
  const m = await t.owner.membership.create({ data: { userId: user.id, organizationId: w.orgId, branchId: w.branch1, roleId: role.id } });
  return { userId: user.id, membershipId: m.id, mobile, email };
}

beforeAll(async () => {
  t = await startApp();
  w = await buildWorld(t.owner);
  for (const [k, m] of Object.entries(w.members)) tok[k] = await login(t, m);
  s = await buildSchool(t, w, tok.principal!, 3, w.members.parent.mobile);
  attendant = await makeAttendant();
  attendantApi = as(t, await login(t, attendant), attendant.membershipId);
}, 60_000);
afterAll(async () => t.close());

describe('FR-TRN-01 vehicles, routes, stops and slab fees', () => {
  it('is an add-on: refused until the school buys it', async () => {
    const res = await api('principal').get('/api/v1/transport/routes').expect(402);
    expect(res.body.error.details.module).toBe('transport');
    await t.owner.branchModule.create({ data: { organizationId: w.orgId, branchId: w.branch1, moduleKey: 'transport', enabled: true, source: 'addon' } });
    await t.owner.branchModule.create({ data: { organizationId: w.orgId, branchId: w.branch2, moduleKey: 'transport', enabled: true, source: 'addon' } });
    t.app.get(IamService).invalidate();
    await api('principal').get('/api/v1/transport/routes').expect(200);
  });

  it('creates a vehicle and a route with ordered stops; duplicates conflict', async () => {
    const v = await api('principal').post('/api/v1/transport/vehicles').send({ registration: 'up32 ab 1234', capacity: 2, driverName: 'Ramesh', driverMobile: '9876500001' }).expect(201);
    vehicleId = v.body.id;
    expect(v.body.registration).toBe('UP32 AB 1234');
    await api('principal').post('/api/v1/transport/vehicles').send({ registration: 'UP32 AB 1234', capacity: 30 }).expect(409);
    const r = await api('principal').post('/api/v1/transport/routes').send({
      name: 'Route 1 – Gomti Nagar', vehicleId,
      stops: [
        { name: 'Patrakar Puram', pickupTime: '07:10', dropTime: '14:20', latitude: 26.8467, longitude: 80.9462, distanceKm: 4 },
        { name: 'Husaria Chauraha', pickupTime: '07:20', dropTime: '14:10', latitude: 26.8600, longitude: 80.9700, distanceKm: 8 },
        { name: 'Far Colony', pickupTime: '06:50', dropTime: '14:40', distanceKm: 30 },
      ],
    }).expect(201);
    routeId = r.body.id;
    const routes = (await api('principal').get('/api/v1/transport/routes').expect(200)).body;
    expect(routes[0]).toMatchObject({ name: 'Route 1 – Gomti Nagar', vehicle: { registration: 'UP32 AB 1234', capacity: 2 }, students: 0, capacityWarning: null });
    stops = routes[0].stops;
    expect(stops.map((x) => x.name)).toEqual(['Patrakar Puram', 'Husaria Chauraha', 'Far Colony']);
    await api('principal2', w.branch2).get(`/api/v1/transport/routes/${routeId}/students`).expect(404);
  });

  it('maps students to stops and assigns the distance-slab fee once', async () => {
    await api('accountant').post('/api/v1/fees/heads/defaults').expect(201);
    const heads = (await api('accountant').get('/api/v1/fees/heads').expect(200)).body as Array<{ id: string; code: string }>;
    const head = heads.find((h) => h.code === 'TRANSPORT')!.id;
    const inst = (amount: number) => [{ name: 'Transport Q1', dueOn: isoDay(10), lines: [{ headId: head, amount }] }, { name: 'Transport Q2', dueOn: isoDay(100), lines: [{ headId: head, amount }] }];
    await api('principal').post('/api/v1/transport/slabs').send({ name: 'Up to 5 km', maxKm: 5, installments: inst(3000_00) }).expect(201);
    await api('principal').post('/api/v1/transport/slabs').send({ name: 'Up to 10 km', maxKm: 10, installments: inst(4500_00) }).expect(201);
    await api('principal').post('/api/v1/transport/slabs').send({ name: 'Dup', maxKm: 10, installments: inst(1) }).expect(409);
    const slabs = (await api('principal').get('/api/v1/transport/slabs').expect(200)).body;
    expect(slabs.map((x: { name: string; yearlyTotal: number }) => [x.name, x.yearlyTotal])).toEqual([['Up to 5 km', 6000_00], ['Up to 10 km', 9000_00]]);

    const [a, b, c] = s.students;
    const m1 = await api('principal').put(`/api/v1/transport/students/${a!.id}`).send({ routeId, pickupStopId: stops[0]!.id, dropStopId: stops[0]!.id }).expect(200);
    expect(m1.body).toMatchObject({ slab: { name: 'Up to 5 km' }, fee: { assigned: 1, invoices: 2 }, capacityWarning: 'near' });
    const m2 = await api('principal').put(`/api/v1/transport/students/${b!.id}`).send({ routeId, pickupStopId: stops[1]!.id, dropStopId: stops[1]!.id }).expect(200);
    expect(m2.body).toMatchObject({ slab: { name: 'Up to 10 km' }, capacityWarning: 'near' });
    // Beyond every slab: mapped, no fee, flagged; three on a 2-seat bus warns "over".
    const m3 = await api('principal').put(`/api/v1/transport/students/${c!.id}`).send({ routeId, pickupStopId: stops[2]!.id, dropStopId: stops[2]!.id }).expect(200);
    expect(m3.body).toMatchObject({ slab: null, noSlab: true, fee: null, capacityWarning: 'over' });
    // Re-mapping to the same slab does not invoice twice.
    const again = await api('principal').put(`/api/v1/transport/students/${a!.id}`).send({ routeId, pickupStopId: stops[0]!.id, dropStopId: stops[1]!.id }).expect(200);
    expect(again.body).toMatchObject({ slab: { name: 'Up to 10 km' }, slabChanged: true });
    const again2 = await api('principal').put(`/api/v1/transport/students/${a!.id}`).send({ routeId, pickupStopId: stops[0]!.id, dropStopId: stops[0]!.id }).expect(200);
    expect(again2.body.fee).toEqual({ assigned: 0, invoices: 0 });
    expect(await t.owner.invoice.count({ where: { studentId: a!.id, title: { startsWith: 'Transport' } } })).toBe(4); // 5 km plan once + 10 km plan once
    const roster = (await api('principal').get(`/api/v1/transport/routes/${routeId}/students`).expect(200)).body;
    expect(roster.map((x: { name: string }) => x.name)).toEqual(['Kid0', 'Kid1', 'Kid2']);
    expect((await api('principal').get('/api/v1/transport/routes').expect(200)).body[0]).toMatchObject({ students: 3, capacityWarning: 'over' });
  });

  it('keeps stop ids on edit and refuses to remove a stop in use', async () => {
    const body = (n: number) => ({ name: 'Route 1 – Gomti Nagar', vehicleId, stops: [{ name: 'Patrakar Puram', pickupTime: '07:15', latitude: 26.8467, longitude: 80.9462, distanceKm: 4 }, { name: 'Husaria Chauraha', pickupTime: '07:25', latitude: 26.86, longitude: 80.97, distanceKm: 8 }, { name: 'Far Colony', distanceKm: 30 }].slice(0, n) });
    await api('principal').put(`/api/v1/transport/routes/${routeId}`).send(body(2)).expect(409);
    await api('principal').put(`/api/v1/transport/routes/${routeId}`).send(body(3)).expect(200);
    const after = (await api('principal').get('/api/v1/transport/routes').expect(200)).body[0];
    expect(after.stops.map((x: { id: string }) => x.id)).toEqual(stops.map((x) => x.id));
    expect(after.stops[0].pickupTime).toBe('07:15');
    await api('principal').delete(`/api/v1/transport/routes/${routeId}`).expect(409);
  });
});

describe('FR-TRN-02 trips and live tracking', () => {
  it('an attendant starts a pickup trip; teachers and parents cannot', async () => {
    await api('teacher').post('/api/v1/transport/trips').send({ routeId, kind: 'pickup' }).expect(403);
    const today = (await attendantApi.get('/api/v1/transport/today').expect(200)).body;
    expect(today.routes[0]).toMatchObject({ id: routeId, vehicle: 'UP32 AB 1234', trips: [] });
    const r = await attendantApi.post('/api/v1/transport/trips').send({ routeId, kind: 'pickup' }).expect(201);
    tripId = r.body.id;
    expect((await attendantApi.post('/api/v1/transport/trips').send({ routeId, kind: 'pickup' }).expect(201)).body).toEqual({ id: tripId, resumed: true });
  });

  it('accepts location while running and alerts guardians of stops within 10 minutes once', async () => {
    const now = Date.now();
    // ~4 km from the first stop: no alert at 20 km/h (≈16 min).
    const far = await attendantApi.post(`/api/v1/transport/trips/${tripId}/locations`).send({ points: [{ latitude: 26.8100, longitude: 80.9462, at: new Date(now - 2000).toISOString() }] }).expect(200);
    expect(far.body).toEqual({ accepted: 1, alerts: 0 });
    // ~0.5 km away: Kid0's guardians (pickup stop 1) are told; Kid1 at stop 2 (~2.9 km, ~12 min) not yet.
    const near = await attendantApi.post(`/api/v1/transport/trips/${tripId}/locations`).send({ points: [{ latitude: 26.8420, longitude: 80.9462, speedKmh: 25, at: new Date(now - 1000).toISOString() }] }).expect(200);
    expect(near.body.accepted).toBe(1);
    expect(near.body.alerts).toBeGreaterThan(0);
    const msgs = await t.owner.message.findMany({ where: { organizationId: w.orgId, templateKey: 'bus_near' } });
    expect(new Set(msgs.map((m) => m.channel))).toEqual(new Set(['in_app'])); // WhatsApp alerts are opt-in
    const again = await attendantApi.post(`/api/v1/transport/trips/${tripId}/locations`).send({ points: [{ latitude: 26.8440, longitude: 80.9462, at: new Date(now).toISOString() }] }).expect(200);
    expect(again.body.alerts).toBe(0);
    // Points from before the trip started are dropped.
    const old = await attendantApi.post(`/api/v1/transport/trips/${tripId}/locations`).send({ points: [{ latitude: 26.8, longitude: 80.9, at: new Date(now - 3_600_000).toISOString() }] }).expect(200);
    expect(old.body.accepted).toBe(0);
  });

  it('parents see their child\'s bus, stop and ETA; other children 404', async () => {
    const mine = (await api('parent').get(`/api/v1/transport/students/${s.students[0]!.id}`).expect(200)).body;
    expect(mine).toMatchObject({ mapped: true, route: 'Route 1 – Gomti Nagar', pickup: { name: 'Patrakar Puram', time: '07:15' }, live: { kind: 'pickup', stop: 'Patrakar Puram' } });
    expect(mine.live.mapUrl).toMatch(/^https:\/\/www\.google\.com\/maps\?q=26\.844/);
    expect(mine.live.etaMinutes).toBeGreaterThanOrEqual(1);
    await api('parent').get(`/api/v1/transport/students/${s.students[1]!.id}`).expect(404);
    // ADR 0010: parents hold organization-wide memberships; the branch add-on still reaches them.
    await t.owner.membership.update({ where: { id: w.members.parent.membershipId }, data: { branchId: null } });
    t.app.get(IamService).invalidate();
    expect((await api('parent').get(`/api/v1/transport/students/${s.students[0]!.id}`).expect(200)).body.mapped).toBe(true);
    const live = (await api('principal').get('/api/v1/transport/live').expect(200)).body;
    expect(live[0]).toMatchObject({ id: tripId, running: true, kind: 'pickup' });
  });
});

describe('FR-TRN-03 boarding log', () => {
  it('marks boarded with offline last-write-wins and notifies guardians once', async () => {
    const [a, b, c] = s.students;
    const t1 = new Date(Date.now() - 120_000).toISOString();
    const t2 = new Date(Date.now() - 60_000).toISOString();
    const r = await attendantApi.post(`/api/v1/transport/trips/${tripId}/boarding`).send({ events: [{ studentId: a!.id, kind: 'boarded', at: t2 }, { studentId: c!.id, kind: 'absent', at: t1 }] }).expect(200);
    expect(r.body).toEqual({ applied: 2, stale: 0 });
    // A queued offline mark from earlier arrives late: ignored.
    const late = await attendantApi.post(`/api/v1/transport/trips/${tripId}/boarding`).send({ events: [{ studentId: a!.id, kind: 'boarded', at: t1 }] }).expect(200);
    expect(late.body).toEqual({ applied: 0, stale: 1 });
    // Then the absent child turns up: boarded replaces absent.
    await attendantApi.post(`/api/v1/transport/trips/${tripId}/boarding`).send({ events: [{ studentId: c!.id, kind: 'boarded', at: t2 }] }).expect(200);
    const trip = (await attendantApi.get(`/api/v1/transport/trips/${tripId}`).expect(200)).body;
    const kid = (name: string) => trip.stops.flatMap((x: { students: Array<{ name: string; events: Record<string, string> }> }) => x.students).find((x: { name: string }) => x.name === name);
    expect(Object.keys(kid('Kid0').events)).toEqual(['boarded']);
    expect(Object.keys(kid('Kid2').events)).toEqual(['boarded']);
    expect(trip.stops.map((x: { name: string }) => x.name)).toEqual(['Patrakar Puram', 'Husaria Chauraha', 'Far Colony']);
    expect(await t.owner.message.count({ where: { organizationId: w.orgId, templateKey: 'bus_boarded', channel: 'in_app' } })).toBeGreaterThanOrEqual(1);
    // A child not on this route.
    const other = await t.owner.student.findFirstOrThrow({ where: { organizationId: w.orgId, firstName: 'OtherSection' } });
    await attendantApi.post(`/api/v1/transport/trips/${tripId}/boarding`).send({ events: [{ studentId: other.id, kind: 'boarded', at: t2 }] }).expect(404);
    expect(b).toBeDefined();
    const parentView = (await api('parent').get(`/api/v1/transport/students/${a!.id}`).expect(200)).body;
    expect(parentView.today).toEqual([expect.objectContaining({ kind: 'boarded', trip: 'pickup' })]);
  });

  it('ending the trip stops tracking; the parent no longer sees the bus', async () => {
    await attendantApi.post(`/api/v1/transport/trips/${tripId}/end`).expect(200);
    const res = await attendantApi.post(`/api/v1/transport/trips/${tripId}/locations`).send({ points: [{ latitude: 26.85, longitude: 80.95, at: new Date().toISOString() }] }).expect(409);
    expect(res.body.error.details.reason).toBe('trip_ended');
    await attendantApi.post('/api/v1/transport/trips').send({ routeId, kind: 'pickup' }).expect(409);
    const mine = (await api('parent').get(`/api/v1/transport/students/${s.students[0]!.id}`).expect(200)).body;
    expect(mine.live).toBeNull();
    // Boarding marks synced after the trip ended (offline phone) are still accepted.
    await attendantApi.post(`/api/v1/transport/trips/${tripId}/boarding`).send({ events: [{ studentId: s.students[1]!.id, kind: 'boarded', at: new Date(Date.now() - 30_000).toISOString() }] }).expect(200);
  });
});
