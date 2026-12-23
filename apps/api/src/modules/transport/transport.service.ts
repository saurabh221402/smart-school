import { Injectable } from '@nestjs/common';
import {
  BUS_ALERT_MINUTES,
  TRIP_MAX_HOURS,
  capacityWarning,
  etaMinutes,
  isoDate,
  localTime,
  mapsLink,
  parseIsoDate,
  resolveSetting,
  slabFor,
  todayIn,
  type zBoarding,
  type zFeeSlab,
  type zLocations,
  type zRoute,
  type zStudentTransport,
  type zTripStart,
  type zVehicle,
} from '@smartschool/contracts';
import { type Tx, enqueueMessages, guardianRecipients, settingLayers } from '@smartschool/db';
import type { z } from 'zod';
import { AuditService } from '../../common/audit/audit.service';
import { requireBranch } from '../../common/auth/principal.decorator';
import { ScopeService } from '../../common/auth/scope.service';
import type { Principal } from '../../common/context/request-context';
import { Db } from '../../common/db/db.service';
import { AppError, notFound } from '../../common/errors/app-error';
import { FeesSetupService } from '../fees/fees-setup.service';

const num = (d: { toNumber(): number } | null | undefined) => (d == null ? null : d.toNumber());
const fullName = (s: { firstName: string; lastName: string | null }) => [s.firstName, s.lastName].filter(Boolean).join(' ');

/** FR-TRN-01..03 vehicles, routes and stops, distance-slab fees, trips with live location and boarding log. */
@Injectable()
export class TransportService {
  constructor(
    private readonly db: Db,
    private readonly scope: ScopeService,
    private readonly audit: AuditService,
    private readonly fees: FeesSetupService,
  ) {}

  // ───────────── vehicles ─────────────

  async vehicles(p: Principal) {
    return this.db.tx.vehicle.findMany({ where: { branchId: requireBranch(p), archivedAt: null }, orderBy: { registration: 'asc' } });
  }

  async createVehicle(p: Principal, input: z.infer<typeof zVehicle>) {
    const tx = this.db.tx;
    const branchId = requireBranch(p);
    if (await tx.vehicle.findFirst({ where: { branchId, registration: input.registration } })) throw new AppError('CONFLICT', { reason: 'duplicate_registration' });
    const v = await tx.vehicle.create({ data: { organizationId: p.organizationId, branchId, ...input } });
    await this.audit.record({ action: 'transport.vehicle.create', entityType: 'vehicle', entityId: v.id, after: { registration: v.registration, capacity: v.capacity } });
    return v;
  }

  async updateVehicle(p: Principal, id: string, input: z.infer<typeof zVehicle>) {
    const tx = this.db.tx;
    const v = await tx.vehicle.findFirst({ where: { id, branchId: requireBranch(p), archivedAt: null } });
    if (!v) throw notFound('vehicle');
    if (input.registration !== v.registration && (await tx.vehicle.findFirst({ where: { branchId: v.branchId, registration: input.registration } }))) throw new AppError('CONFLICT', { reason: 'duplicate_registration' });
    const out = await tx.vehicle.update({ where: { id }, data: { driverName: null, driverMobile: null, attendantName: null, attendantMobile: null, ...input } });
    await this.audit.record({ action: 'transport.vehicle.update', entityType: 'vehicle', entityId: id, before: { registration: v.registration, capacity: v.capacity }, after: { registration: out.registration, capacity: out.capacity } });
    return out;
  }

  async archiveVehicle(p: Principal, id: string) {
    const tx = this.db.tx;
    const v = await tx.vehicle.findFirst({ where: { id, branchId: requireBranch(p), archivedAt: null } });
    if (!v) throw notFound('vehicle');
    await tx.transportRoute.updateMany({ where: { vehicleId: id }, data: { vehicleId: null } });
    await tx.vehicle.update({ where: { id }, data: { archivedAt: new Date() } });
    await this.audit.record({ action: 'transport.vehicle.archive', entityType: 'vehicle', entityId: id });
    return { archived: true };
  }

  // ───────────── routes and stops ─────────────

  async routes(p: Principal) {
    const tx = this.db.tx;
    const branchId = requireBranch(p);
    const year = await tx.academicYear.findFirst({ where: { branchId, isCurrent: true } });
    const routes = await tx.transportRoute.findMany({ where: { branchId, archivedAt: null }, include: { stops: { orderBy: { order: 'asc' } } }, orderBy: { name: 'asc' } });
    const vehicles = await tx.vehicle.findMany({ where: { id: { in: routes.flatMap((r) => (r.vehicleId ? [r.vehicleId] : [])) } } });
    const counts = year ? await tx.studentTransport.groupBy({ by: ['routeId'], where: { academicYearId: year.id, routeId: { in: routes.map((r) => r.id) } }, _count: { _all: true } }) : [];
    return routes.map((r) => {
      const vehicle = vehicles.find((v) => v.id === r.vehicleId) ?? null;
      const students = counts.find((c) => c.routeId === r.id)?._count._all ?? 0;
      return {
        id: r.id,
        name: r.name,
        vehicle: vehicle && { id: vehicle.id, registration: vehicle.registration, capacity: vehicle.capacity },
        students,
        capacityWarning: capacityWarning(students, vehicle?.capacity),
        stops: r.stops.map((s) => ({ id: s.id, order: s.order, name: s.name, pickupTime: s.pickupTime, dropTime: s.dropTime, latitude: num(s.latitude), longitude: num(s.longitude), distanceKm: num(s.distanceKm) })),
      };
    });
  }

  private async assertVehicle(tx: Tx, branchId: string, vehicleId: string | null | undefined) {
    if (vehicleId && !(await tx.vehicle.findFirst({ where: { id: vehicleId, branchId, archivedAt: null } }))) throw notFound('vehicle');
  }

  async createRoute(p: Principal, input: z.infer<typeof zRoute>) {
    const tx = this.db.tx;
    const branchId = requireBranch(p);
    await this.assertVehicle(tx, branchId, input.vehicleId);
    if (await tx.transportRoute.findFirst({ where: { branchId, name: input.name } })) throw new AppError('CONFLICT', { reason: 'duplicate_route' });
    const r = await tx.transportRoute.create({
      data: {
        organizationId: p.organizationId, branchId, name: input.name, vehicleId: input.vehicleId ?? null,
        stops: { create: input.stops.map((s, i) => ({ organizationId: p.organizationId, order: i + 1, ...s })) },
      },
    });
    await this.audit.record({ action: 'transport.route.create', entityType: 'transport_route', entityId: r.id, after: input });
    return { id: r.id };
  }

  /** Stops are matched by position: existing stops keep their ids so student mappings survive edits. */
  async updateRoute(p: Principal, id: string, input: z.infer<typeof zRoute>) {
    const tx = this.db.tx;
    const route = await tx.transportRoute.findFirst({ where: { id, branchId: requireBranch(p), archivedAt: null }, include: { stops: { orderBy: { order: 'asc' } } } });
    if (!route) throw notFound('transport_route');
    await this.assertVehicle(tx, route.branchId, input.vehicleId);
    if (input.name !== route.name && (await tx.transportRoute.findFirst({ where: { branchId: route.branchId, name: input.name } }))) throw new AppError('CONFLICT', { reason: 'duplicate_route' });
    const removed = route.stops.slice(input.stops.length).map((s) => s.id);
    if (removed.length && (await tx.studentTransport.count({ where: { OR: [{ pickupStopId: { in: removed } }, { dropStopId: { in: removed } }] } }))) {
      throw new AppError('CONFLICT', { reason: 'stop_in_use' });
    }
    await tx.routeStop.deleteMany({ where: { id: { in: removed } } });
    // Move kept stops out of the way of the unique (routeId, order) index before renumbering.
    for (const s of route.stops.slice(0, input.stops.length)) await tx.routeStop.update({ where: { id: s.id }, data: { order: 1000 + s.order } });
    for (const [i, s] of input.stops.entries()) {
      const existing = route.stops[i];
      const data = { order: i + 1, name: s.name, pickupTime: s.pickupTime ?? null, dropTime: s.dropTime ?? null, latitude: s.latitude ?? null, longitude: s.longitude ?? null, distanceKm: s.distanceKm };
      if (existing) await tx.routeStop.update({ where: { id: existing.id }, data });
      else await tx.routeStop.create({ data: { organizationId: route.organizationId, routeId: id, ...data } });
    }
    await tx.transportRoute.update({ where: { id }, data: { name: input.name, vehicleId: input.vehicleId ?? null } });
    await this.audit.record({ action: 'transport.route.update', entityType: 'transport_route', entityId: id, before: { name: route.name, stops: route.stops.length }, after: input });
    return { id };
  }

  async archiveRoute(p: Principal, id: string) {
    const tx = this.db.tx;
    const route = await tx.transportRoute.findFirst({ where: { id, branchId: requireBranch(p), archivedAt: null } });
    if (!route) throw notFound('transport_route');
    const year = await tx.academicYear.findFirst({ where: { branchId: route.branchId, isCurrent: true } });
    if (year && (await tx.studentTransport.count({ where: { routeId: id, academicYearId: year.id } }))) throw new AppError('CONFLICT', { reason: 'route_in_use' });
    await tx.transportRoute.update({ where: { id }, data: { archivedAt: new Date() } });
    await this.audit.record({ action: 'transport.route.archive', entityType: 'transport_route', entityId: id });
    return { archived: true };
  }

  // ───────────── distance-slab fees (FR-TRN-01) ─────────────

  private async currentYear(tx: Tx, branchId: string) {
    const year = await tx.academicYear.findFirst({ where: { branchId, isCurrent: true } });
    if (!year) throw new AppError('VALIDATION_FAILED', { reason: 'no_current_year' });
    return year;
  }

  async slabs(p: Principal) {
    const tx = this.db.tx;
    const branchId = requireBranch(p);
    const year = await tx.academicYear.findFirst({ where: { branchId, isCurrent: true } });
    if (!year) return [];
    const slabs = await tx.transportFeeSlab.findMany({ where: { academicYearId: year.id }, orderBy: { maxKm: 'asc' } });
    const structures = await tx.feeStructure.findMany({ where: { id: { in: slabs.map((s) => s.structureId) } }, include: { installments: { include: { lines: true }, orderBy: { order: 'asc' } } } });
    return slabs.map((s) => {
      const st = structures.find((x) => x.id === s.structureId);
      const total = st?.installments.reduce((t, i) => t + i.lines.reduce((a, l) => a + Number(l.amount), 0), 0) ?? 0;
      return { id: s.id, name: s.name, maxKm: num(s.maxKm), structureId: s.structureId, installments: st?.installments.length ?? 0, yearlyTotal: total };
    });
  }

  /** A slab is a branch-wide fee structure (no class) so the regular fee engine invoices and collects it. */
  async createSlab(p: Principal, input: z.infer<typeof zFeeSlab>) {
    const tx = this.db.tx;
    const branchId = requireBranch(p);
    const year = await this.currentYear(tx, branchId);
    const headIds = [...new Set(input.installments.flatMap((i) => i.lines.map((l) => l.headId)))];
    if ((await tx.feeHead.count({ where: { id: { in: headIds }, branchId } })) !== headIds.length) throw notFound('fee_head');
    if (await tx.transportFeeSlab.findFirst({ where: { academicYearId: year.id, maxKm: input.maxKm } })) throw new AppError('CONFLICT', { reason: 'duplicate_slab' });
    const structure = await tx.feeStructure.create({
      data: {
        organizationId: p.organizationId, branchId, academicYearId: year.id, classId: null, category: 'all', name: input.name, plan: input.plan,
        installments: {
          create: input.installments.map((inst, i) => ({
            organizationId: p.organizationId, name: inst.name, dueOn: parseIsoDate(inst.dueOn), order: i + 1,
            lines: { create: inst.lines.filter((l) => l.amount > 0).map((l) => ({ organizationId: p.organizationId, headId: l.headId, amount: BigInt(l.amount) })) },
          })),
        },
      },
    });
    const slab = await tx.transportFeeSlab.create({ data: { organizationId: p.organizationId, branchId, academicYearId: year.id, name: input.name, maxKm: input.maxKm, structureId: structure.id } });
    await this.audit.record({ action: 'transport.slab.create', entityType: 'transport_fee_slab', entityId: slab.id, after: { ...input, structureId: structure.id } });
    return { id: slab.id, structureId: structure.id };
  }

  // ───────────── student mapping ─────────────

  async routeStudents(p: Principal, routeId: string) {
    const tx = this.db.tx;
    const route = await tx.transportRoute.findFirst({ where: { id: routeId, branchId: requireBranch(p) }, include: { stops: true } });
    if (!route) throw notFound('transport_route');
    const year = await this.currentYear(tx, route.branchId);
    const maps = await tx.studentTransport.findMany({ where: { routeId, academicYearId: year.id } });
    const students = await tx.student.findMany({
      where: { id: { in: maps.map((m) => m.studentId) } },
      select: { id: true, firstName: true, lastName: true, admissionNo: true, enrolments: { where: { academicYearId: year.id, status: 'active' }, select: { section: { select: { name: true, class: { select: { name: true } } } } } } },
    });
    const slabs = await tx.transportFeeSlab.findMany({ where: { id: { in: maps.flatMap((m) => (m.slabId ? [m.slabId] : [])) } } });
    const stop = (id: string) => route.stops.find((s) => s.id === id);
    return maps
      .map((m) => {
        const s = students.find((x) => x.id === m.studentId)!;
        const e = s.enrolments[0]?.section;
        return {
          studentId: m.studentId, name: fullName(s), admissionNo: s.admissionNo, section: e ? `${e.class.name}-${e.name}` : null,
          pickupStop: stop(m.pickupStopId)?.name ?? null, pickupStopId: m.pickupStopId, pickupOrder: stop(m.pickupStopId)?.order ?? 0,
          dropStop: stop(m.dropStopId)?.name ?? null, dropStopId: m.dropStopId, slab: slabs.find((x) => x.id === m.slabId)?.name ?? null,
        };
      })
      .sort((a, b) => a.pickupOrder - b.pickupOrder || a.name.localeCompare(b.name));
  }

  /** Maps a student to pickup and drop stops; assigns the distance-slab fee once per slab. */
  async mapStudent(p: Principal, studentId: string, input: z.infer<typeof zStudentTransport>) {
    const tx = this.db.tx;
    const branchId = requireBranch(p);
    await this.scope.assertStudent(tx, p, studentId, 'transport.manage');
    const year = await this.currentYear(tx, branchId);
    const enrolled = await tx.enrolment.findFirst({ where: { studentId, academicYearId: year.id, status: 'active' } });
    if (!enrolled) throw notFound('student');
    const route = await tx.transportRoute.findFirst({ where: { id: input.routeId, branchId, archivedAt: null }, include: { stops: true } });
    if (!route) throw notFound('transport_route');
    const pickup = route.stops.find((s) => s.id === input.pickupStopId);
    const drop = route.stops.find((s) => s.id === input.dropStopId);
    if (!pickup || !drop) throw notFound('stop');
    const km = Math.max(num(pickup.distanceKm) ?? 0, num(drop.distanceKm) ?? 0);
    const slabs = await tx.transportFeeSlab.findMany({ where: { academicYearId: year.id } });
    const slab = slabFor(slabs.map((s) => ({ ...s, maxKm: num(s.maxKm)! })), km);
    const before = await tx.studentTransport.findUnique({ where: { academicYearId_studentId: { academicYearId: year.id, studentId } } });
    const data = { routeId: route.id, pickupStopId: pickup.id, dropStopId: drop.id, slabId: slab?.id ?? null };
    await tx.studentTransport.upsert({
      where: { academicYearId_studentId: { academicYearId: year.id, studentId } },
      create: { organizationId: p.organizationId, branchId, academicYearId: year.id, studentId, ...data },
      update: data,
    });
    let fee: { assigned: number; invoices: number } | null = null;
    if (input.assignFee && slab) fee = await this.fees.assign(p, slab.structureId, [studentId]);
    const vehicle = route.vehicleId ? await tx.vehicle.findUnique({ where: { id: route.vehicleId } }) : null;
    const mapped = await tx.studentTransport.count({ where: { routeId: route.id, academicYearId: year.id } });
    await this.audit.record({ action: 'transport.student.map', entityType: 'student', entityId: studentId, before, after: { ...data, km } });
    return {
      slab: slab ? { id: slab.id, name: slab.name } : null,
      noSlab: !slab && slabs.length > 0,
      fee,
      /** A different earlier slab keeps its invoices; the accountant adjusts them (FR-FEE-02 rule: never rewrite history silently). */
      slabChanged: !!before?.slabId && before.slabId !== (slab?.id ?? null),
      capacityWarning: capacityWarning(mapped, vehicle?.capacity),
    };
  }

  async unmapStudent(p: Principal, studentId: string) {
    const tx = this.db.tx;
    const year = await this.currentYear(tx, requireBranch(p));
    const m = await tx.studentTransport.findFirst({ where: { studentId, academicYearId: year.id, branchId: requireBranch(p) } });
    if (!m) throw notFound('student');
    await tx.studentTransport.delete({ where: { id: m.id } });
    await this.audit.record({ action: 'transport.student.unmap', entityType: 'student', entityId: studentId, before: m });
    return { removed: true };
  }

  // ───────────── trips (FR-TRN-02) ─────────────

  /** Routes with today's pickup and drop trips, for the attendant's start screen. */
  async today(p: Principal) {
    const tx = this.db.tx;
    const branchId = requireBranch(p);
    const branch = await tx.branch.findUniqueOrThrow({ where: { id: branchId } });
    const date = todayIn(branch.timezone);
    const routes = await tx.transportRoute.findMany({ where: { branchId, archivedAt: null }, orderBy: { name: 'asc' } });
    const trips = await tx.trip.findMany({ where: { branchId, date } });
    const vehicles = await tx.vehicle.findMany({ where: { id: { in: routes.flatMap((r) => (r.vehicleId ? [r.vehicleId] : [])) } } });
    return {
      date: isoDate(date),
      routes: routes.map((r) => ({
        id: r.id, name: r.name, vehicle: vehicles.find((v) => v.id === r.vehicleId)?.registration ?? null,
        trips: trips.filter((t) => t.routeId === r.id).map((t) => ({ id: t.id, kind: t.kind, startedAt: t.startedAt, endedAt: t.endedAt, lastSeenAt: t.lastSeenAt })),
      })),
    };
  }

  async startTrip(p: Principal, input: z.infer<typeof zTripStart>) {
    const tx = this.db.tx;
    const branchId = requireBranch(p);
    const route = await tx.transportRoute.findFirst({ where: { id: input.routeId, branchId, archivedAt: null } });
    if (!route) throw notFound('transport_route');
    const branch = await tx.branch.findUniqueOrThrow({ where: { id: branchId } });
    const date = todayIn(branch.timezone);
    const existing = await tx.trip.findUnique({ where: { routeId_date_kind: { routeId: route.id, date, kind: input.kind } } });
    if (existing) {
      if (existing.endedAt) throw new AppError('CONFLICT', { reason: 'trip_ended' });
      return { id: existing.id, resumed: true };
    }
    const t = await tx.trip.create({ data: { organizationId: p.organizationId, branchId, routeId: route.id, kind: input.kind, date, startedBy: p.membershipId } });
    await this.audit.record({ action: 'transport.trip.start', entityType: 'trip', entityId: t.id, after: { routeId: route.id, kind: input.kind } });
    return { id: t.id, resumed: false };
  }

  async endTrip(p: Principal, id: string) {
    const tx = this.db.tx;
    const t = await tx.trip.findFirst({ where: { id, branchId: requireBranch(p) } });
    if (!t) throw notFound('trip');
    if (t.endedAt) return { endedAt: t.endedAt };
    const out = await tx.trip.update({ where: { id }, data: { endedAt: new Date() } });
    await this.audit.record({ action: 'transport.trip.end', entityType: 'trip', entityId: id });
    return { endedAt: out.endedAt };
  }

  private async tripFor(tx: Tx, p: Principal, id: string) {
    const t = await tx.trip.findFirst({ where: { id, branchId: requireBranch(p) } });
    if (!t) throw notFound('trip');
    return t;
  }

  private static expired(t: { startedAt: Date }) {
    return Date.now() - t.startedAt.getTime() > TRIP_MAX_HOURS * 3_600_000;
  }

  /** Attendant view: stops in travel order with students and their boarding state. */
  async trip(p: Principal, id: string) {
    const tx = this.db.tx;
    const t = await this.tripFor(tx, p, id);
    const route = await tx.transportRoute.findUniqueOrThrow({ where: { id: t.routeId }, include: { stops: { orderBy: { order: 'asc' } } } });
    const year = await this.currentYear(tx, t.branchId);
    const maps = await tx.studentTransport.findMany({ where: { routeId: t.routeId, academicYearId: year.id } });
    const students = await tx.student.findMany({ where: { id: { in: maps.map((m) => m.studentId) }, status: 'active' }, select: { id: true, firstName: true, lastName: true, admissionNo: true } });
    const events = await tx.boardingEvent.findMany({ where: { tripId: id } });
    const stops = t.kind === 'pickup' ? route.stops : [...route.stops].reverse();
    return {
      id: t.id, kind: t.kind, date: isoDate(t.date), route: { id: route.id, name: route.name }, startedAt: t.startedAt, endedAt: t.endedAt,
      last: t.lastLatitude && t.lastLongitude ? { latitude: num(t.lastLatitude), longitude: num(t.lastLongitude), at: t.lastSeenAt } : null,
      stops: stops.map((s) => ({
        id: s.id, name: s.name, time: t.kind === 'pickup' ? s.pickupTime : s.dropTime,
        students: maps
          .filter((m) => (t.kind === 'pickup' ? m.pickupStopId : m.dropStopId) === s.id)
          .flatMap((m) => {
            const st = students.find((x) => x.id === m.studentId);
            if (!st) return [];
            const ev = events.filter((e) => e.studentId === st.id);
            return [{ id: st.id, name: fullName(st), admissionNo: st.admissionNo, events: Object.fromEntries(ev.map((e) => [e.kind, e.at])) }];
          }),
      })),
    };
  }

  /**
   * Location pings, accepted only while the trip runs (DPDP, PRD 2.3). Each ping may trigger the
   * one-time "bus is 10 minutes away" alert for upcoming stops with coordinates.
   */
  async addLocations(p: Principal, id: string, input: z.infer<typeof zLocations>) {
    const tx = this.db.tx;
    const t = await this.tripFor(tx, p, id);
    if (t.endedAt || TransportService.expired(t)) throw new AppError('CONFLICT', { reason: 'trip_ended' });
    const now = Date.now();
    const points = input.points
      .map((x) => ({ ...x, at: new Date(x.at) }))
      .filter((x) => x.at.getTime() >= t.startedAt.getTime() - 60_000 && x.at.getTime() <= now + 60_000)
      .sort((a, b) => a.at.getTime() - b.at.getTime());
    if (!points.length) return { accepted: 0, alerts: 0 };
    await tx.tripLocation.createMany({ data: points.map((x) => ({ organizationId: t.organizationId, tripId: id, latitude: x.latitude, longitude: x.longitude, speedKmh: x.speedKmh ?? null, at: x.at })) });
    const latest = points.at(-1)!;
    if (!t.lastSeenAt || latest.at > t.lastSeenAt) {
      await tx.trip.update({ where: { id }, data: { lastLatitude: latest.latitude, lastLongitude: latest.longitude, lastSeenAt: latest.at } });
    }
    const alerts = await this.nearAlerts(tx, t, latest);
    return { accepted: points.length, alerts };
  }

  private async channels(tx: Tx, organizationId: string, branchId: string): Promise<Array<'whatsapp' | 'in_app'>> {
    return resolveSetting('transport.whatsappAlerts', await settingLayers(tx, organizationId, branchId)) ? ['in_app', 'whatsapp'] : ['in_app'];
  }

  private async nearAlerts(tx: Tx, t: { id: string; organizationId: string; branchId: string; routeId: string; kind: 'pickup' | 'drop'; alertedStopIds: string[] }, at: { latitude: number; longitude: number; speedKmh?: number }) {
    const route = await tx.transportRoute.findUniqueOrThrow({ where: { id: t.routeId }, include: { stops: { orderBy: { order: 'asc' } } } });
    const due = route.stops.filter((s) => s.latitude && s.longitude && !t.alertedStopIds.includes(s.id)).map((s) => ({ s, eta: etaMinutes(at, { latitude: num(s.latitude)!, longitude: num(s.longitude)! }, at.speedKmh) })).filter((x) => x.eta <= BUS_ALERT_MINUTES);
    if (!due.length) return 0;
    const year = await this.currentYear(tx, t.branchId);
    const branch = await tx.branch.findUniqueOrThrow({ where: { id: t.branchId } });
    const channels = await this.channels(tx, t.organizationId, t.branchId);
    let sent = 0;
    for (const { s, eta } of due) {
      const maps = await tx.studentTransport.findMany({ where: { academicYearId: year.id, routeId: t.routeId, ...(t.kind === 'pickup' ? { pickupStopId: s.id } : { dropStopId: s.id }) } });
      // Students already marked absent for this trip are not alerted.
      const absent = new Set((await tx.boardingEvent.findMany({ where: { tripId: t.id, kind: 'absent' } })).map((e) => e.studentId));
      const guardians = await guardianRecipients(tx, maps.map((m) => m.studentId).filter((x) => !absent.has(x)));
      const seen = new Map<string, NonNullable<ReturnType<typeof guardians.get>>[number]>();
      for (const list of guardians.values()) for (const r of list) seen.set(r.key, r);
      sent += await enqueueMessages(tx, {
        organizationId: t.organizationId, branchId: t.branchId, templateKey: 'bus_near', channels,
        params: { school: branch.name, route: route.name, stop: s.name, minutes: String(Math.max(1, eta)) },
        recipients: [...seen.values()], idempotencyPrefix: `bus_near:${t.id}:${s.id}`,
      });
    }
    await tx.trip.update({ where: { id: t.id }, data: { alertedStopIds: [...t.alertedStopIds, ...due.map((x) => x.s.id)] } });
    return sent;
  }

  /**
   * FR-TRN-03 boarding log. Works offline: the phone queues events with the time they happened;
   * a later sync never overwrites a newer mark (last write wins by event time). Parents are told once.
   */
  async board(p: Principal, id: string, input: z.infer<typeof zBoarding>) {
    const tx = this.db.tx;
    const t = await this.tripFor(tx, p, id);
    const year = await this.currentYear(tx, t.branchId);
    const route = await tx.transportRoute.findUniqueOrThrow({ where: { id: t.routeId }, include: { stops: true } });
    const maps = await tx.studentTransport.findMany({ where: { routeId: t.routeId, academicYearId: year.id, studentId: { in: input.events.map((e) => e.studentId) } } });
    const branch = await tx.branch.findUniqueOrThrow({ where: { id: t.branchId } });
    const channels = await this.channels(tx, t.organizationId, t.branchId);
    let applied = 0;
    let stale = 0;
    const notify: Array<{ studentId: string; kind: 'boarded' | 'dropped'; at: Date }> = [];
    for (const e of input.events) {
      const m = maps.find((x) => x.studentId === e.studentId);
      if (!m) throw notFound('student');
      const at = new Date(e.at);
      if (at.getTime() > Date.now() + 5 * 60_000) throw new AppError('VALIDATION_FAILED', { fields: [{ path: 'events.at', message: 'future_time' }] });
      const prev = await tx.boardingEvent.findUnique({ where: { tripId_studentId_kind: { tripId: id, studentId: e.studentId, kind: e.kind } } });
      if (prev && prev.at >= at) {
        stale++;
        continue;
      }
      await tx.boardingEvent.upsert({
        where: { tripId_studentId_kind: { tripId: id, studentId: e.studentId, kind: e.kind } },
        create: { organizationId: t.organizationId, tripId: id, studentId: e.studentId, kind: e.kind, at, by: p.membershipId },
        update: { at, by: p.membershipId },
      });
      // Marking boarded clears an earlier "absent" (and the other way round) so the roster stays consistent.
      if (e.kind === 'absent') await tx.boardingEvent.deleteMany({ where: { tripId: id, studentId: e.studentId, kind: { in: ['boarded', 'dropped'] }, at: { lt: at } } });
      else await tx.boardingEvent.deleteMany({ where: { tripId: id, studentId: e.studentId, kind: 'absent', at: { lt: at } } });
      applied++;
      if (!prev && e.kind !== 'absent') notify.push({ studentId: e.studentId, kind: e.kind, at });
    }
    if (notify.length) {
      const students = await tx.student.findMany({ where: { id: { in: notify.map((n) => n.studentId) } }, select: { id: true, firstName: true } });
      const guardians = await guardianRecipients(tx, notify.map((n) => n.studentId));
      for (const n of notify) {
        const m = maps.find((x) => x.studentId === n.studentId)!;
        const stop = route.stops.find((s) => s.id === (t.kind === 'pickup' ? m.pickupStopId : m.dropStopId));
        await enqueueMessages(tx, {
          organizationId: t.organizationId, branchId: t.branchId, templateKey: n.kind === 'boarded' ? 'bus_boarded' : 'bus_dropped', channels,
          params: { school: branch.name, student: students.find((s) => s.id === n.studentId)?.firstName ?? '', route: route.name, stop: stop?.name ?? '', time: localTime(branch.timezone, n.at) },
          recipients: guardians.get(n.studentId) ?? [], idempotencyPrefix: `bus_${n.kind}:${id}:${n.studentId}`,
        });
      }
    }
    if (applied) await this.audit.record({ action: 'transport.boarding.mark', entityType: 'trip', entityId: id, after: { events: input.events.length, applied, stale } });
    return { applied, stale };
  }

  // ───────────── tracking views ─────────────

  /** Transport is on for a branch through the plan or a bought add-on, and not switched off there. */
  private async moduleOn(tx: Tx, organizationId: string, branchId: string) {
    const sw = await tx.branchModule.findUnique({ where: { branchId_moduleKey: { branchId, moduleKey: 'transport' } } });
    if (sw && !sw.enabled) return false;
    if (sw?.source === 'addon') return true;
    const org = await tx.organization.findUniqueOrThrow({ where: { id: organizationId }, select: { planKey: true } });
    const plan = await tx.plan.findUnique({ where: { key: org.planKey } });
    return Array.isArray(plan?.entitlements) && (plan.entitlements as string[]).includes('transport');
  }

  /** Admin live board: running trips of the branch. */
  async live(p: Principal) {
    const tx = this.db.tx;
    const branchId = requireBranch(p);
    const branch = await tx.branch.findUniqueOrThrow({ where: { id: branchId } });
    const trips = await tx.trip.findMany({ where: { branchId, date: todayIn(branch.timezone) }, orderBy: { startedAt: 'asc' } });
    const routes = await tx.transportRoute.findMany({ where: { id: { in: trips.map((t) => t.routeId) } } });
    const counts = await tx.boardingEvent.groupBy({ by: ['tripId', 'kind'], where: { tripId: { in: trips.map((t) => t.id) } }, _count: { _all: true } });
    return trips.map((t) => {
      const running = !t.endedAt && !TransportService.expired(t);
      const lat = num(t.lastLatitude);
      const lng = num(t.lastLongitude);
      return {
        id: t.id, route: routes.find((r) => r.id === t.routeId)?.name ?? '', kind: t.kind, running, startedAt: t.startedAt, endedAt: t.endedAt, lastSeenAt: t.lastSeenAt,
        mapUrl: running && lat != null && lng != null ? mapsLink(lat, lng) : null,
        boarded: counts.find((c) => c.tripId === t.id && c.kind === 'boarded')?._count._all ?? 0,
        dropped: counts.find((c) => c.tripId === t.id && c.kind === 'dropped')?._count._all ?? 0,
        absent: counts.find((c) => c.tripId === t.id && c.kind === 'absent')?._count._all ?? 0,
      };
    });
  }

  /** Parent / student view: their bus, stop, ETA while a trip runs and today's boarding marks. */
  async forStudent(p: Principal, studentId: string) {
    const tx = this.db.tx;
    await this.scope.assertStudent(tx, p, studentId, 'transport.track');
    const student = await tx.student.findUniqueOrThrow({ where: { id: studentId }, select: { branchId: true } });
    if (!(await this.moduleOn(tx, p.organizationId, student.branchId))) return { mapped: false as const };
    const year = await tx.academicYear.findFirst({ where: { branchId: student.branchId, isCurrent: true } });
    const m = year ? await tx.studentTransport.findUnique({ where: { academicYearId_studentId: { academicYearId: year.id, studentId } } }) : null;
    if (!m) return { mapped: false as const };
    const route = await tx.transportRoute.findUniqueOrThrow({ where: { id: m.routeId }, include: { stops: { orderBy: { order: 'asc' } } } });
    const vehicle = route.vehicleId ? await tx.vehicle.findUnique({ where: { id: route.vehicleId } }) : null;
    const branch = await tx.branch.findUniqueOrThrow({ where: { id: student.branchId } });
    const trips = await tx.trip.findMany({ where: { routeId: route.id, date: todayIn(branch.timezone) }, orderBy: { startedAt: 'asc' } });
    const events = await tx.boardingEvent.findMany({ where: { tripId: { in: trips.map((t) => t.id) }, studentId }, orderBy: { at: 'asc' } });
    const pickup = route.stops.find((s) => s.id === m.pickupStopId)!;
    const drop = route.stops.find((s) => s.id === m.dropStopId)!;
    const running = trips.find((t) => !t.endedAt && !TransportService.expired(t)) ?? null;
    let live: { kind: string; lastSeenAt: Date | null; mapUrl: string | null; etaMinutes: number | null; stop: string } | null = null;
    if (running) {
      const stop = running.kind === 'pickup' ? pickup : drop;
      const lat = num(running.lastLatitude);
      const lng = num(running.lastLongitude);
      const sLat = num(stop.latitude);
      const sLng = num(stop.longitude);
      live = {
        kind: running.kind, stop: stop.name, lastSeenAt: running.lastSeenAt,
        mapUrl: lat != null && lng != null ? mapsLink(lat, lng) : null,
        etaMinutes: lat != null && lng != null && sLat != null && sLng != null ? etaMinutes({ latitude: lat, longitude: lng }, { latitude: sLat, longitude: sLng }) : null,
      };
    }
    return {
      mapped: true as const,
      route: route.name,
      vehicle: vehicle && { registration: vehicle.registration, driverName: vehicle.driverName, driverMobile: vehicle.driverMobile, attendantName: vehicle.attendantName, attendantMobile: vehicle.attendantMobile },
      pickup: { name: pickup.name, time: pickup.pickupTime },
      drop: { name: drop.name, time: drop.dropTime },
      live,
      today: events.map((e) => ({ kind: e.kind, at: e.at, trip: trips.find((t) => t.id === e.tripId)?.kind ?? null })),
    };
  }
}
