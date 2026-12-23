import { randomUUID } from 'node:crypto';
import { hash } from '@node-rs/argon2';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { createPrismaClient, type PrismaClient } from '@smartschool/db';
import request from 'supertest';
import { AuthService } from '../src/modules/auth/auth.service';
import { loadEnv } from '../src/config/env';
import { createApp } from '../src/main';

export const PASSWORD = 'Correct-Horse-42';
let passwordHash: string | undefined;

export interface TestApp {
  app: NestExpressApplication;
  http: () => ReturnType<typeof request>;
  owner: PrismaClient;
  close: () => Promise<void>;
}

export async function startApp(): Promise<TestApp> {
  const env = loadEnv();
  const app = await createApp(env);
  await app.init();
  const owner = createPrismaClient(process.env.TEST_DATABASE_URL!);
  return {
    app,
    http: () => request(app.getHttpServer()),
    owner,
    close: async () => {
      await app.close();
      await owner.$disconnect();
    },
  };
}

let mobileSeq = Math.floor(Math.random() * 1_000_000);
/** Reserved fake range for tests: +91 6000xxxxxx. */
export const fakeMobile = () => `+916000${String(mobileSeq++ % 1_000_000).padStart(6, '0')}`;

export interface Member {
  userId: string;
  membershipId: string;
  mobile: string;
  email: string;
}

export interface World {
  orgId: string;
  branch1: string;
  branch2: string;
  members: Record<'owner' | 'principal' | 'principal2' | 'teacher' | 'accountant' | 'parent', Member>;
}

/** One organization with two branches and one user per role. Written as owner (bypasses RLS). */
export async function buildWorld(owner: PrismaClient, opts: { plan?: string } = {}): Promise<World> {
  passwordHash ??= await hash(PASSWORD, { memoryCost: 19_456, timeCost: 2, parallelism: 1 });
  const orgId = randomUUID();
  await owner.organization.create({ data: { id: orgId, name: `School ${orgId.slice(0, 6)}`, planKey: opts.plan ?? 'growth', planStatus: 'active' } });
  const branch1 = randomUUID();
  const branch2 = randomUUID();
  await owner.branch.createMany({
    data: [
      { id: branch1, organizationId: orgId, code: 'MAIN', name: 'Main campus' },
      { id: branch2, organizationId: orgId, code: 'EAST', name: 'East campus' },
    ],
  });
  const roles = await owner.role.findMany({ where: { organizationId: null } });
  const roleId = (key: string) => roles.find((r) => r.key === key)!.id;
  const make = async (role: string, branchId: string | null): Promise<Member> => {
    const mobile = fakeMobile();
    const email = `${role}.${randomUUID().slice(0, 8)}@test.smartschool.in`;
    const user = await owner.user.create({ data: { name: `Test ${role}`, mobile, email, passwordHash } });
    const m = await owner.membership.create({ data: { userId: user.id, organizationId: orgId, branchId, roleId: roleId(role) } });
    return { userId: user.id, membershipId: m.id, mobile, email };
  };
  return {
    orgId,
    branch1,
    branch2,
    members: {
      owner: await make('owner', null),
      principal: await make('principal', branch1),
      principal2: await make('principal', branch2),
      teacher: await make('teacher', branch1),
      accountant: await make('accountant', branch1),
      parent: await make('parent', branch1),
    },
  };
}

export async function login(t: TestApp, m: Member): Promise<string> {
  const res = await t.http().post('/api/v1/auth/login').send({ identifier: m.email, password: PASSWORD }).expect(200);
  if (!res.body.twoFactorRequired) return res.body.accessToken as string;
  // FR-AUTH-06: platform admins and 2FA users complete sign-in with the code from the mock SMS.
  const user = await t.owner.user.findFirstOrThrow({ where: { email: m.email } });
  const code = t.app.get(AuthService).devOtps.get(user.mobile!)!;
  const done = await t.http().post('/api/v1/auth/2fa/verify').send({ challenge: res.body.challenge, code }).expect(200);
  return done.body.accessToken as string;
}

/** Authenticated request helper with membership header. */
export function as(t: TestApp, token: string, membershipId?: string, branchId?: string) {
  const withHeaders = (r: request.Test) => {
    r.set('authorization', `Bearer ${token}`);
    if (membershipId) r.set('x-membership-id', membershipId);
    if (branchId) r.set('x-branch-id', branchId);
    return r;
  };
  return {
    get: (url: string) => withHeaders(t.http().get(url)),
    post: (url: string) => withHeaders(t.http().post(url)),
    put: (url: string) => withHeaders(t.http().put(url)),
    patch: (url: string) => withHeaders(t.http().patch(url)),
    delete: (url: string) => withHeaders(t.http().delete(url)),
  };
}

export const isoDay = (offsetDays = 0) => {
  const d = new Date(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date()) + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + offsetDays);
  return d.toISOString().slice(0, 10);
};

export interface School {
  sectionA: string;
  sectionB: string;
  students: Array<{ id: string; guardianMobile: string }>;
}

/**
 * A working branch for attendance/communication tests: current year spanning today, no weekly
 * off days, class 5 A/B, the world's teacher as class teacher of 5-A, `count` students in 5-A.
 */
export async function buildSchool(t: TestApp, w: World, token: string, count = 5, parentMobile?: string): Promise<School> {
  const api = as(t, token, w.members.principal.membershipId);
  const y = Number(isoDay().slice(0, 4));
  await api.post('/api/v1/academic-years').send({ name: `${y}-${String(y + 1).slice(2)}`, startsOn: isoDay(-90), endsOn: isoDay(270), isCurrent: true }).expect(201);
  await api.put('/api/v1/settings/branch/attendance.weeklyOffDays').send({ value: [] }).expect(200);
  await api.post('/api/v1/academics/classes/bulk').send({ classes: ['5'], sections: ['A', 'B'] }).expect(201);
  const classes = (await api.get('/api/v1/academics/classes').expect(200)).body.classes;
  const sectionA = classes[0].sections.find((s: { name: string }) => s.name === 'A').id;
  const sectionB = classes[0].sections.find((s: { name: string }) => s.name === 'B').id;
  await api.post('/api/v1/academics/assignments').send({ sectionId: sectionA, membershipId: w.members.teacher.membershipId, isClassTeacher: true }).expect(201);
  const students: School['students'] = [];
  for (let i = 0; i < count; i++) {
    const guardianMobile = i === 0 && parentMobile ? parentMobile : fakeMobile();
    const res = await api.post('/api/v1/students').send({ firstName: `Kid${i}`, sectionId: sectionA, guardians: [{ name: `Parent ${i}`, relation: 'father', mobile: guardianMobile, preferredLanguage: i % 2 ? 'hi' : 'en' }] }).expect(201);
    students.push({ id: res.body.id, guardianMobile });
  }
  await api.post('/api/v1/students').send({ firstName: 'OtherSection', sectionId: sectionB, guardians: [{ name: 'Parent B', relation: 'mother', mobile: fakeMobile() }] }).expect(201);
  return { sectionA, sectionB, students };
}
