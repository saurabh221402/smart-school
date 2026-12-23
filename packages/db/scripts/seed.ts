import { hash } from '@node-rs/argon2';
import { CBSE_8_POINT, CO_SCHOLASTIC_3_POINT, DEFAULT_PAY_COMPONENTS, DEFAULT_SUBJECTS, SCHEME_PRESETS, STANDARD_CLASSES } from '@smartschool/contracts';
import type { Prisma } from '../generated/prisma/client';
import { createPrismaClient } from '../src/client';
import { seedReference } from '../src/seed/reference';
import { uuidv7 } from '../src/uuid';
import * as reports from '../src/reports';
import { requireEnv } from './env';

/**
 * Development and demo seed (PRD 17.6, FR-ONB-04). Creates reference data plus one demo
 * organization flagged `is_demo` (excluded from business metrics) with two CBSE branches,
 * Nursery–12 in two sections each, 30 staff and 1,200 students with parents, including
 * siblings across branches. Phones use the reserved fake range +91 6000xxxxxx.
 * Deterministic (seeded random) and idempotent: an existing demo school is left as is.
 * Attendance, fees and exams are added by their milestones.
 */
export const DEMO_PASSWORD = 'Demo@School2026';
const DEMO_ORG = 'Green Valley Public School (Demo)';

let state = 20261223;
const rand = () => ((state = (state * 1103515245 + 12345) % 2147483648) / 2147483648);
const pick = <T,>(arr: readonly T[]) => arr[Math.floor(rand() * arr.length)]!;

const BOYS = ['Aarav', 'Vivaan', 'Aditya', 'Vihaan', 'Arjun', 'Sai', 'Reyansh', 'Ayaan', 'Krishna', 'Ishaan', 'Shaurya', 'Atharv', 'Kabir', 'Rudra', 'Arnav', 'Dhruv', 'Ansh', 'Kiaan', 'Yash', 'Pranav', 'Aryan', 'Rohan', 'Kartik', 'Dev'];
const GIRLS = ['Saanvi', 'Ananya', 'Diya', 'Aadhya', 'Pari', 'Myra', 'Anika', 'Navya', 'Kavya', 'Riya', 'Ira', 'Prisha', 'Siya', 'Avni', 'Meera', 'Tara', 'Kiara', 'Ishita', 'Aarohi', 'Nandini', 'Sneha', 'Pooja', 'Tanvi', 'Khushi'];
const SURNAMES = ['Sharma', 'Verma', 'Gupta', 'Singh', 'Kumar', 'Agarwal', 'Jain', 'Mehta', 'Chopra', 'Malhotra', 'Bansal', 'Saxena', 'Mishra', 'Pandey', 'Yadav', 'Chauhan', 'Rawat', 'Bhatia', 'Kapoor', 'Arora', 'Sethi', 'Goel', 'Tiwari', 'Srivastava'];
const MEN = ['Rajesh', 'Sunil', 'Amit', 'Vikas', 'Manoj', 'Sanjay', 'Deepak', 'Rakesh', 'Ashok', 'Vinod', 'Pankaj', 'Rahul', 'Naveen', 'Ajay', 'Sandeep'];
const WOMEN = ['Sunita', 'Pooja', 'Neha', 'Anjali', 'Priya', 'Kavita', 'Rekha', 'Meena', 'Seema', 'Nisha', 'Ritu', 'Shalini', 'Geeta', 'Swati', 'Payal'];

const SUBJECTS_BY_BAND: Record<string, string[]> = {
  pre: ['ENG', 'HIN', 'MATH', 'EVS', 'ART'],
  primary: ['ENG', 'HIN', 'MATH', 'EVS', 'COMP', 'ART', 'PE'],
  middle: ['ENG', 'HIN', 'MATH', 'SCI', 'SST', 'SKT', 'COMP', 'ART', 'PE'],
  senior: ['ENG', 'PHY', 'CHEM', 'MATH', 'BIO', 'COMP', 'PE'],
};
const band = (order: number) => (order <= 2 ? 'pre' : order <= 7 ? 'primary' : order <= 12 ? 'middle' : 'senior');

const PEOPLE = [
  { key: 'owner', name: 'Rajesh Malhotra', branch: null, mobile: '+916000000001' },
  { key: 'principal', name: 'Sunita Sharma', branch: 'MAIN', mobile: '+916000000002' },
  { key: 'branch_admin', name: 'Amit Verma', branch: 'MAIN', mobile: '+916000000003' },
  { key: 'accountant', name: 'Pooja Agarwal', branch: 'MAIN', mobile: '+916000000004' },
  { key: 'teacher', name: 'Neha Gupta', branch: 'MAIN', mobile: '+916000000005' },
  { key: 'staff', name: 'Ramesh Kumar', branch: 'MAIN', mobile: '+916000000006' },
  { key: 'parent', name: 'Vikram Singh', branch: 'MAIN', mobile: '+916000000007' },
  { key: 'principal', name: 'Anil Kapoor', branch: 'EAST', mobile: '+916000000008' },
] as const;

const HOLIDAYS = [
  ['2026-08-15', 'Independence Day'], ['2026-08-28', 'Raksha Bandhan'], ['2026-09-04', 'Janmashtami'],
  ['2026-10-02', 'Gandhi Jayanti'], ['2026-10-20', 'Dussehra'], ['2026-11-08', 'Diwali'], ['2026-11-09', 'Govardhan Puja'],
  ['2026-11-24', 'Guru Nanak Jayanti'], ['2026-12-25', 'Christmas'], ['2027-01-26', 'Republic Day'], ['2027-03-04', 'Holi'],
] as const;

const chunk = <T,>(arr: T[], n = 1000) => Array.from({ length: Math.ceil(arr.length / n) }, (_, i) => arr.slice(i * n, i * n + n));

async function main() {
  const prisma = createPrismaClient(requireEnv('DATABASE_URL'));
  await seedReference(prisma);
  const passwordHash = await hash(DEMO_PASSWORD, { memoryCost: 19_456, timeCost: 2, parallelism: 1 });

  const admin = await prisma.user.upsert({
    where: { email: 'platform@smartschool.in' },
    create: { name: 'smartSchool Support', email: 'platform@smartschool.in', mobile: '+916000000099', passwordHash, isPlatformAdmin: true },
    update: {},
  });

  const existing = await prisma.organization.findFirst({ where: { name: DEMO_ORG, isDemo: true, archivedAt: null }, include: { _count: { select: { branches: true } } } });
  if (existing) {
    const students = await prisma.student.count({ where: { organizationId: existing.id } });
    if (students > 0) {
      await addOns(prisma, existing.id);
      console.log('Demo school already exists; add-ons are up to date.');
      await prisma.$disconnect();
      return;
    }
    // Older demo without people data: archive it (nothing deleted; archived schools are hidden at sign-in).
    await prisma.organization.update({ where: { id: existing.id }, data: { archivedAt: new Date(), name: `${DEMO_ORG} – archived ${new Date().toISOString().slice(0, 10)}` } });
    console.log('Archived the previous demo school and created a fresh one.');
  }

  const started = Date.now();
  const orgId = uuidv7();
  await prisma.organization.create({
    data: { id: orgId, name: DEMO_ORG, legalName: 'Green Valley Education Trust', state: 'Delhi', planKey: 'premium', planStatus: 'active', isDemo: true },
  });
  const branches = [
    { id: uuidv7(), code: 'MAIN', name: 'Green Valley – Dwarka', city: 'New Delhi', state: 'Delhi', pincode: '110075', phone: '+911140000000' },
    { id: uuidv7(), code: 'EAST', name: 'Green Valley – Noida', city: 'Noida', state: 'Uttar Pradesh', pincode: '201309', phone: '+911204000000' },
  ];
  const roles = await prisma.role.findMany({ where: { organizationId: null } });
  const roleId = (k: string) => roles.find((r) => r.key === k)!.id;

  // Branch structure: year, holidays, subjects, classes and sections.
  const sectionsByBranch = new Map<string, Array<{ id: string; classOrder: number; label: string }>>();
  const yearByBranch = new Map<string, string>();
  for (const b of branches) {
    await prisma.branch.create({
      data: { id: b.id, organizationId: orgId, code: b.code, name: b.name, board: 'CBSE', phone: b.phone, address: { line1: b.code === 'MAIN' ? 'Sector 12' : 'Sector 62', city: b.city, state: b.state, pincode: b.pincode } },
    });
    const yearId = uuidv7();
    yearByBranch.set(b.id, yearId);
    await prisma.academicYear.create({ data: { id: yearId, organizationId: orgId, branchId: b.id, name: '2026-27', startsOn: new Date('2026-04-01'), endsOn: new Date('2027-03-31'), isCurrent: true } });
    await prisma.holiday.createMany({ data: HOLIDAYS.map(([d, name]) => ({ organizationId: orgId, branchId: b.id, date: new Date(d), name })) });
    const subjects = DEFAULT_SUBJECTS.map((s) => ({ id: uuidv7(), organizationId: orgId, branchId: b.id, code: s.code, name: s.name, nameHi: s.nameHi, type: s.type }));
    await prisma.subject.createMany({ data: subjects });
    const subjectId = new Map<string, string>(subjects.map((s) => [s.code, s.id]));
    const sections: Array<{ id: string; classOrder: number; label: string }> = [];
    for (const c of STANDARD_CLASSES) {
      const classId = uuidv7();
      await prisma.class.create({ data: { id: classId, organizationId: orgId, branchId: b.id, academicYearId: yearId, name: c.name, nameHi: c.nameHi, order: c.order } });
      await prisma.classSubject.createMany({
        data: SUBJECTS_BY_BAND[band(c.order)]!.map((code) => ({ organizationId: orgId, classId, subjectId: subjectId.get(code)!, isOptional: ['SKT', 'BIO', 'COMP'].includes(code) && c.order > 7 })),
      });
      for (const name of ['A', 'B']) {
        const id = uuidv7();
        await prisma.section.create({ data: { id, organizationId: orgId, branchId: b.id, academicYearId: yearId, classId, name, capacity: 40, room: `${c.order + 1}${name}` } });
        sections.push({ id, classOrder: c.order, label: `${c.name}-${name}` });
      }
    }
    sectionsByBranch.set(b.id, sections);
  }
  const branchId = (code: string | null) => (code ? branches.find((b) => b.code === code)!.id : null);

  // Named demo users (one per role), then 15 staff per branch.
  const users = new Map<string, string>();
  for (const p of PEOPLE) {
    const u = await prisma.user.upsert({
      where: { mobile: p.mobile },
      create: { name: p.name, mobile: p.mobile, email: `${p.key}.${p.branch?.toLowerCase() ?? 'org'}@demo.smartschool.in`, passwordHash },
      update: {},
    });
    users.set(p.mobile, u.id);
  }
  let mobileSeq = 100;
  const nextMobile = () => `+916000${String(mobileSeq++).padStart(6, '0')}`;
  const staffRows: Array<{ id: string; organizationId: string; branchId: string; userId: string; membershipId: string; employeeCode: string; name: string; mobile: string; designation: string; type: 'teaching' | 'non_teaching'; joinedOn: Date }> = [];
  const teachersByBranch = new Map<string, string[]>();
  for (const b of branches) {
    const named = PEOPLE.filter((p) => p.branch === b.code && p.key !== 'parent');
    const people: Array<{ name: string; mobile: string; role: string; designation: string; existing: boolean }> = named.map((p) => ({ name: p.name, mobile: p.mobile, role: p.key, designation: p.key === 'teacher' ? 'TGT Mathematics' : p.key === 'principal' ? 'Principal' : p.key === 'accountant' ? 'Accountant' : p.key === 'staff' ? 'Office assistant' : 'Office administrator', existing: true }));
    if (b.code === 'EAST') people.push({ name: 'Mohit Bansal', mobile: nextMobile(), role: 'accountant', designation: 'Accountant', existing: false });
    for (let i = people.length; i < 15; i++) {
      const woman = rand() < 0.7;
      people.push({ name: `${pick(woman ? WOMEN : MEN)} ${pick(SURNAMES)}`, mobile: nextMobile(), role: 'teacher', designation: pick(['PRT', 'TGT English', 'TGT Science', 'TGT Hindi', 'PGT Physics', 'PGT Commerce', 'PRT Mathematics']), existing: false });
    }
    const teacherMemberships: string[] = [];
    for (const [i, p] of people.entries()) {
      const userId = users.get(p.mobile) ?? (await prisma.user.create({ data: { name: p.name, mobile: p.mobile, passwordHash, status: 'active' } })).id;
      users.set(p.mobile, userId);
      const membership = await prisma.membership.create({ data: { userId, organizationId: orgId, branchId: b.id, roleId: roleId(p.role) } });
      if (p.role === 'teacher') teacherMemberships.push(membership.id);
      staffRows.push({
        id: uuidv7(), organizationId: orgId, branchId: b.id, userId, membershipId: membership.id, employeeCode: `${b.code}-${String(i + 1).padStart(3, '0')}`,
        name: p.name, mobile: p.mobile, designation: p.designation, type: p.role === 'staff' ? 'non_teaching' : 'teaching', joinedOn: new Date(Date.UTC(2015 + (i % 10), 3, 1)),
      });
    }
    teachersByBranch.set(b.id, teacherMemberships);
    await prisma.sequence.create({ data: { organizationId: orgId, branchId: b.id, key: 'employee', nextValue: people.length + 1 } });
  }
  await prisma.staff.createMany({ data: staffRows });
  const ownerUser = users.get('+916000000001')!;
  await prisma.membership.create({ data: { userId: ownerUser, organizationId: orgId, branchId: null, roleId: roleId('owner') } });

  // Class teachers: Neha Gupta (teacher.main) gets 5-A; others fill sections in order.
  for (const b of branches) {
    const sections = sectionsByBranch.get(b.id)!;
    const teachers = teachersByBranch.get(b.id)!;
    const ordered = b.code === 'MAIN' ? [sections.find((s) => s.label === '5-A')!, ...sections.filter((s) => s.label !== '5-A')] : sections;
    await prisma.teacherAssignment.createMany({
      data: teachers.map((m, i) => ({ organizationId: orgId, branchId: b.id, membershipId: m, sectionId: ordered[i]!.id, isClassTeacher: true })),
    });
  }

  // Families and students: 600 per branch, 20 per section; ~15% sibling pairs, some across branches.
  type Kid = { branchId: string; sectionId: string; first: string; gender: 'male' | 'female' };
  type Family = { surname: string; father: { name: string; mobile: string }; mother: { name: string; mobile: string }; kids: Kid[] };
  const families: Family[] = [];
  const newFamily = (surname = pick(SURNAMES)): Family => ({ surname, father: { name: `${pick(MEN)} ${surname}`, mobile: nextMobile() }, mother: { name: `${pick(WOMEN)} ${surname}`, mobile: nextMobile() }, kids: [] });
  for (const b of branches) {
    for (const s of sectionsByBranch.get(b.id)!) {
      for (let i = 0; i < 20; i++) {
        const gender = rand() < 0.5 ? 'male' : 'female';
        const kid: Kid = { branchId: b.id, sectionId: s.id, first: pick(gender === 'male' ? BOYS : GIRLS), gender };
        const existing = families.length > 30 && rand() < 0.15 ? families[Math.floor(rand() * families.length)] : undefined;
        if (existing && existing.kids.length < 3 && !existing.kids.some((k) => k.sectionId === s.id)) existing.kids.push(kid);
        else families.push({ ...newFamily(), kids: [kid] });
      }
    }
  }
  // Demo parent Vikram Singh: one child in MAIN 5-A and one in EAST 2-A (siblings across branches).
  const vikram = families.find((f) => f.kids.length === 1 && f.kids[0]!.branchId === branches[0]!.id && sectionsByBranch.get(branches[0]!.id)!.find((s) => s.id === f.kids[0]!.sectionId)?.label === '5-A')!;
  vikram.surname = 'Singh';
  vikram.father = { name: 'Vikram Singh', mobile: '+916000000007' };
  const eastKid = families.find((f) => f !== vikram && f.kids.length === 1 && f.kids[0]!.branchId === branches[1]!.id && sectionsByBranch.get(branches[1]!.id)!.find((s) => s.id === f.kids[0]!.sectionId)?.label === '2-A')!;
  vikram.kids.push(eastKid.kids[0]!);
  families.splice(families.indexOf(eastKid), 1);
  // The chairman is also a parent (one account, several roles: FR-AUTH-01).
  const ownerFamily = families.find((f) => f !== vikram && f.kids.length === 1 && f.kids[0]!.branchId === branches[0]!.id)!;
  ownerFamily.surname = 'Malhotra';
  ownerFamily.father = { name: 'Rajesh Malhotra', mobile: '+916000000001' };

  const guardianUsers: Array<{ id: string; mobile: string; name: string }> = [];
  const guardians: Array<{ id: string; organizationId: string; userId: string; name: string; mobile: string }> = [];
  const students: Prisma.StudentCreateManyInput[] = [];
  const links: Prisma.StudentGuardianCreateManyInput[] = [];
  const enrolments: Prisma.EnrolmentCreateManyInput[] = [];
  const parentMemberships = new Set<string>();
  const rollBySection = new Map<string, number>();
  const admissionSeq = new Map<string, number>();
  for (const f of families) {
    const ids: Record<'father' | 'mother', string> = { father: '', mother: '' };
    for (const who of ['father', 'mother'] as const) {
      const person = f[who];
      let userId = users.get(person.mobile);
      if (!userId) {
        userId = uuidv7();
        users.set(person.mobile, userId);
        guardianUsers.push({ id: userId, mobile: person.mobile, name: person.name });
      }
      const gid = uuidv7();
      ids[who] = gid;
      guardians.push({ id: gid, organizationId: orgId, userId, name: person.name, mobile: person.mobile });
    }
    for (const k of f.kids) {
      const id = uuidv7();
      const code = branches.find((b) => b.id === k.branchId)!.code;
      const seq = (admissionSeq.get(k.branchId) ?? 0) + 1;
      admissionSeq.set(k.branchId, seq);
      const admissionNo = `${code}/2026/${String(seq).padStart(4, '0')}`;
      const roll = (rollBySection.get(k.sectionId) ?? 0) + 1;
      rollBySection.set(k.sectionId, roll);
      const order = sectionsByBranch.get(k.branchId)!.find((s) => s.id === k.sectionId)!.classOrder;
      const birthYear = 2026 - (order + 3) - 1;
      students.push({
        id, organizationId: orgId, branchId: k.branchId, admissionNo, firstName: k.first, lastName: f.surname, gender: k.gender,
        dob: new Date(Date.UTC(birthYear, Math.floor(rand() * 12), 1 + Math.floor(rand() * 28))),
        bloodGroup: pick(['A+', 'B+', 'O+', 'AB+', 'B-', 'O-']), category: pick(['GEN', 'GEN', 'OBC', 'SC', 'EWS']),
        apaarId: rand() < 0.7 ? String(100000000000 + Math.floor(rand() * 899999999999)) : null,
        pen: rand() < 0.8 ? String(10000000000 + Math.floor(rand() * 89999999999)) : null,
        address: { line1: `House ${1 + Math.floor(rand() * 400)}, Sector ${1 + Math.floor(rand() * 30)}`, city: branches.find((b) => b.id === k.branchId)!.city },
        admittedOn: new Date(Date.UTC(2026 - Math.min(order, 8), 3, 1)),
        searchText: `${k.first} ${f.surname} ${admissionNo} ${f.father.mobile.slice(-10)} ${f.mother.mobile.slice(-10)}`.toLowerCase(),
      });
      links.push({ organizationId: orgId, studentId: id, guardianId: ids.father, relation: 'father', isPrimary: true });
      links.push({ organizationId: orgId, studentId: id, guardianId: ids.mother, relation: 'mother', isPrimary: false });
      enrolments.push({ organizationId: orgId, branchId: k.branchId, studentId: id, academicYearId: yearByBranch.get(k.branchId)!, sectionId: k.sectionId, rollNo: roll });
      for (const who of ['father', 'mother'] as const) parentMemberships.add(`${users.get(f[who].mobile)}`);
    }
  }
  for (const part of chunk(guardianUsers)) await prisma.user.createMany({ data: part.map((u) => ({ id: u.id, mobile: u.mobile, name: u.name, status: 'invited' as const })) });
  for (const part of chunk(guardians)) await prisma.guardian.createMany({ data: part, skipDuplicates: true });
  for (const part of chunk(students, 500)) await prisma.student.createMany({ data: part });
  for (const part of chunk(links)) await prisma.studentGuardian.createMany({ data: part });
  for (const part of chunk(enrolments)) await prisma.enrolment.createMany({ data: part });
  const membershipRows = [...parentMemberships].map((userId) => ({ userId, organizationId: orgId, branchId: null, roleId: roleId('parent') }));
  for (const part of chunk(membershipRows)) await prisma.membership.createMany({ data: part, skipDuplicates: true });
  for (const b of branches) {
    await prisma.sequence.create({ data: { organizationId: orgId, branchId: b.id, key: 'admission', period: '2026', nextValue: (admissionSeq.get(b.id) ?? 0) + 1 } });
  }

  await addOns(prisma, orgId);
  await prisma.$disconnect();
  console.log(`\nDemo school ready in ${((Date.now() - started) / 1000).toFixed(1)} s: ${DEMO_ORG}`);
  console.log(`  ${branches.length} branches · ${staffRows.length} staff · ${students.length} students · ${families.length} families`);
  console.log(`Password for every demo user: ${DEMO_PASSWORD}`);
  for (const p of PEOPLE) console.log(`  ${p.key.padEnd(13)} ${p.branch ?? 'ALL '}  ${p.key}.${p.branch?.toLowerCase() ?? 'org'}@demo.smartschool.in`);
  console.log(`  platform admin       ${admin.email}\n`);
}

/**
 * Idempotent per-milestone demo data, safe to run on an existing demo school:
 * M3 credits allowance, 60 school days of attendance and calendar events.
 */
async function addOns(prisma: ReturnType<typeof createPrismaClient>, orgId: string) {
  const branches = await prisma.branch.findMany({ where: { organizationId: orgId } });
  const org = await prisma.organization.findUniqueOrThrow({ where: { id: orgId } });
  // ADR 0010: parents hold one organization-wide membership. Consolidate older per-branch ones.
  const parentRoleId = (await prisma.role.findFirstOrThrow({ where: { key: 'parent', organizationId: null } })).id;
  const perBranch = await prisma.membership.findMany({ where: { organizationId: orgId, roleId: parentRoleId, branchId: { not: null } }, orderBy: { createdAt: 'asc' } });
  const seen = new Set((await prisma.membership.findMany({ where: { organizationId: orgId, roleId: parentRoleId, branchId: null }, select: { userId: true } })).map((m) => m.userId));
  for (const m of perBranch) {
    if (seen.has(m.userId)) await prisma.membership.update({ where: { id: m.id }, data: { status: 'ended' } });
    else {
      await prisma.membership.update({ where: { id: m.id }, data: { branchId: null } });
      seen.add(m.userId);
    }
  }
  const plan = await prisma.plan.findUnique({ where: { key: org.planKey } });
  for (const b of branches) {
    // FR-COM-03 yearly allowance: included credits per student.
    if ((await prisma.creditLedger.count({ where: { branchId: b.id } })) === 0) {
      const students = await prisma.student.count({ where: { branchId: b.id, status: 'active' } });
      await prisma.creditLedger.create({ data: { organizationId: orgId, branchId: b.id, delta: (plan?.includedCredits ?? 40) * students, reason: 'allowance' } });
    }
    // FR-COM-05 a few calendar events.
    if ((await prisma.calendarEvent.count({ where: { branchId: b.id } })) === 0) {
      const creator = await prisma.membership.findFirstOrThrow({ where: { organizationId: orgId, branchId: b.id, role: { key: 'principal' } } });
      await prisma.calendarEvent.createMany({
        data: [
          { title: 'Parent-teacher meeting', type: 'ptm' as const, startsOn: new Date('2027-01-09'), endsOn: new Date('2027-01-09') },
          { title: 'Annual sports day', type: 'event' as const, startsOn: new Date('2027-01-23'), endsOn: new Date('2027-01-23') },
          { title: 'Pre-board examinations (Classes 10 and 12)', type: 'exam' as const, startsOn: new Date('2027-01-11'), endsOn: new Date('2027-01-20') },
          { title: 'Annual examinations', type: 'exam' as const, startsOn: new Date('2027-02-25'), endsOn: new Date('2027-03-12') },
        ].map((e) => ({ ...e, organizationId: orgId, branchId: b.id, createdBy: creator.id })),
      });
    }
    // PRD 17.6: 60 school days of attendance before today (IST), skipping Sundays and holidays.
    if ((await prisma.attendanceSession.count({ where: { branchId: b.id } })) === 0) {
      const year = await prisma.academicYear.findFirstOrThrow({ where: { branchId: b.id, isCurrent: true } });
      const holidays = new Set((await prisma.holiday.findMany({ where: { branchId: b.id } })).map((h) => h.date.toISOString().slice(0, 10)));
      const sections = await prisma.section.findMany({ where: { academicYearId: year.id }, include: { assignments: { where: { isClassTeacher: true } }, enrolments: { where: { status: 'active' }, select: { studentId: true } } } });
      const fallbackMarker = (await prisma.membership.findFirstOrThrow({ where: { organizationId: orgId, branchId: b.id, role: { key: 'principal' } } })).id;
      const chronic = new Set(sections.flatMap((s) => s.enrolments.slice(0, 1).map((e) => e.studentId)).filter((_, i) => i % 6 === 0));
      const today = new Date(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date()) + 'T00:00:00Z');
      const days: Date[] = [];
      for (let d = new Date(today.getTime() - 864e5); days.length < 60 && d >= year.startsOn; d = new Date(d.getTime() - 864e5)) {
        if (d.getUTCDay() !== 0 && !holidays.has(d.toISOString().slice(0, 10))) days.push(d);
      }
      const sessions: Prisma.AttendanceSessionCreateManyInput[] = [];
      const marks: Prisma.AttendanceMarkCreateManyInput[] = [];
      for (const day of days) {
        for (const s of sections) {
          const id = uuidv7();
          sessions.push({ id, organizationId: orgId, branchId: b.id, academicYearId: year.id, sectionId: s.id, date: day, slot: 'day', markedBy: s.assignments[0]?.membershipId ?? fallbackMarker, markedAt: new Date(day.getTime() + 3.5 * 3600_000) });
          for (const e of s.enrolments) {
            const r = rand();
            const absentP = chronic.has(e.studentId) ? 0.32 : 0.05;
            const status = r < absentP ? 'absent' : r < absentP + 0.02 ? 'late' : r < absentP + 0.025 ? 'half_day' : 'present';
            marks.push({ organizationId: orgId, sessionId: id, studentId: e.studentId, status });
          }
        }
      }
      for (const part of chunk(sessions, 2000)) await prisma.attendanceSession.createMany({ data: part });
      for (const part of chunk(marks, 5000)) await prisma.attendanceMark.createMany({ data: part });
      console.log(`  ${b.code}: ${sessions.length} attendance sessions, ${marks.length} marks`);
    }
    await seedFees(prisma, orgId, b.id, b.code);
    await seedSite(prisma, orgId, b.id, b.code, b.name);
    await seedExams(prisma, orgId, b.id, b.code);
    await seedTimetable(prisma, orgId, b.id);
    if (b.code === 'MAIN') await seedTransport(prisma, orgId, b.id);
    if (b.code === 'MAIN') await seedPayroll(prisma, orgId, b.id);
    if (b.code === 'MAIN') await seedLibrary(prisma, orgId, b.id);
    if (b.code === 'MAIN') await seedAi(prisma, orgId, b.id);
    if (b.code === 'MAIN') await seedAdmissionsCrm(prisma, orgId, b.id);
    // Demo teacher (+916000000005) also teaches Maths and Science in their class, for marks entry.
    const teacher = await prisma.membership.findFirst({ where: { organizationId: orgId, branchId: b.id, user: { mobile: '+916000000005' }, role: { key: 'teacher' } } });
    if (teacher && (await prisma.teacherAssignment.count({ where: { membershipId: teacher.id, subjectId: { not: null } } })) === 0) {
      const ct = await prisma.teacherAssignment.findFirst({ where: { membershipId: teacher.id, isClassTeacher: true }, include: { section: true } });
      if (ct) {
        const sections = await prisma.section.findMany({ where: { classId: ct.section.classId } });
        const subjects = await prisma.subject.findMany({ where: { branchId: b.id, code: { in: ['MATH', 'SCI', 'EVS'] }, classes: { some: { classId: ct.section.classId } } } });
        await prisma.teacherAssignment.createMany({ data: sections.flatMap((sec) => subjects.map((sub) => ({ organizationId: orgId, branchId: b.id, membershipId: teacher.id, sectionId: sec.id, subjectId: sub.id }))), skipDuplicates: true });
      }
    }
    // FR-RPT-03 read model for trends: 60 days of daily metrics.
    if ((await prisma.dailyMetric.count({ where: { branchId: b.id } })) === 0) {
      const today = new Date(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date()) + 'T00:00:00Z');
      for (let i = 60; i >= 0; i--) await reports.computeDailyMetrics(prisma, orgId, b.id, new Date(today.getTime() - i * 864e5));
      console.log(`  ${code(b.code)}: 61 days of metrics`);
    }
  }
}

const code = (c: string) => c;

/** M8 admissions CRM on the main campus: add-on, online applications with a ₹500 fee, a pipeline with history. */
async function seedAdmissionsCrm(prisma: ReturnType<typeof createPrismaClient>, orgId: string, branchId: string) {
  if (await prisma.branchModule.findUnique({ where: { branchId_moduleKey: { branchId, moduleKey: 'admissions_crm' } } })) return;
  await prisma.branchModule.create({ data: { organizationId: orgId, branchId, moduleKey: 'admissions_crm', enabled: true, source: 'addon' } });
  for (const [key, value] of [['admissions.onlineApplications', true], ['admissions.registrationFee', 500]] as const) {
    await prisma.setting.create({ data: { organizationId: orgId, branchId, scope: 'branch', key, value } });
  }
  const owner = (await prisma.membership.findFirstOrThrow({ where: { organizationId: orgId, branchId, role: { key: 'branch_admin' } } })).id;
  const extra = [
    { childName: 'Vihaan Saxena', classSought: '3', guardianName: 'Pankaj Saxena', mobile: '+916000900004', source: 'referral', stage: 'offer' as const },
    { childName: 'Myra Arora', classSought: 'LKG', guardianName: 'Ritu Arora', mobile: '+916000900005', source: 'facebook', stage: 'test' as const },
    { childName: 'Ayaan Goel', classSought: '7', guardianName: 'Naveen Goel', mobile: '+916000900006', source: 'google', stage: 'lost' as const, lostReason: 'fees' },
    { childName: 'Tanvi Bhatia', classSought: '1', guardianName: 'Neha Bhatia', mobile: '+916000900007', source: 'phone', stage: 'enquiry' as const },
  ];
  await prisma.enquiry.createMany({ data: extra.map((e) => ({ ...e, organizationId: orgId, branchId })) });
  const all = await prisma.enquiry.findMany({ where: { branchId } });
  const order = ['enquiry', 'visit_scheduled', 'application', 'test', 'offer'];
  for (const [i, e] of all.entries()) {
    const followUp = e.stage === 'lost' || e.stage === 'admitted' ? null : new Date(Date.now() + (i - 1) * 6 * 3600_000);
    await prisma.enquiry.update({ where: { id: e.id }, data: { ownerMembershipId: owner, nextFollowUpAt: followUp } });
    const events: Array<{ kind: string; fromStage?: string; toStage?: string; note?: string }> = [{ kind: 'created', toStage: 'enquiry', note: e.source }];
    const reach = e.stage === 'lost' ? 2 : Math.max(0, order.indexOf(e.stage));
    for (let k = 1; k <= reach; k++) events.push({ kind: 'stage', fromStage: order[k - 1], toStage: order[k] });
    if (e.stage === 'lost') events.push({ kind: 'stage', fromStage: order[reach], toStage: 'lost', note: 'fees' });
    events.push({ kind: 'call', note: 'Spoke to the parent; shared the fee structure.' });
    await prisma.enquiryEvent.createMany({ data: events.map((ev, k) => ({ organizationId: orgId, enquiryId: e.id, by: owner, at: new Date(e.createdAt.getTime() + k * 86_400_000), ...ev })) });
  }
  console.log(`  MAIN: admissions CRM with ${all.length} enquiries`);
}

/** M8 library add-on on the main campus: a small catalogue and a few loans (one overdue, for the demo parent's child). */
async function seedLibrary(prisma: ReturnType<typeof createPrismaClient>, orgId: string, branchId: string) {
  if (await prisma.book.count({ where: { branchId } })) return;
  await prisma.branchModule.upsert({ where: { branchId_moduleKey: { branchId, moduleKey: 'library' } }, create: { organizationId: orgId, branchId, moduleKey: 'library', enabled: true, source: 'addon' }, update: { enabled: true, source: 'addon' } });
  const titles = [
    ['Wings of Fire', 'A. P. J. Abdul Kalam', '9788173711466', 'Biography'], ['Malgudi Days', 'R. K. Narayan', '9780143333623', 'Stories'], ['The Story of My Experiments with Truth', 'M. K. Gandhi', '9788172345105', 'Biography'],
    ['Panchatantra', 'Vishnu Sharma', null, 'Stories'], ['Godan', 'Premchand', null, 'Hindi literature'], ['NCERT Mathematics Class 5', 'NCERT', null, 'Textbook'],
    ['Ignited Minds', 'A. P. J. Abdul Kalam', '9780143029823', 'Non-fiction'], ['The Jungle Book', 'Rudyard Kipling', null, 'Stories'],
  ] as const;
  let n = 1;
  const copyIds: string[] = [];
  for (const [title, author, isbn, subject] of titles) {
    const book = await prisma.book.create({
      data: { organizationId: orgId, branchId, title, authors: [author], isbn, subject, rack: `R-${(n % 4) + 1}`, copies: { create: [0, 1, 2].map(() => ({ organizationId: orgId, branchId, accessionNo: `LIB-${String(n++).padStart(4, '0')}` })) } },
      include: { copies: true },
    });
    copyIds.push(book.copies[0]!.id);
  }
  const issuer = (await prisma.membership.findFirstOrThrow({ where: { organizationId: orgId, branchId, role: { key: 'principal' } } })).id;
  const parent = await prisma.guardian.findMany({ where: { organizationId: orgId, mobile: '+916000000007' }, select: { id: true } });
  const kid = await prisma.studentGuardian.findFirst({ where: { guardianId: { in: parent.map((g) => g.id) }, student: { branchId } }, select: { studentId: true } });
  const others = await prisma.student.findMany({ where: { branchId, status: 'active' }, select: { id: true }, take: 3, orderBy: { admissionNo: 'asc' } });
  const today = new Date(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date()) + 'T00:00:00Z');
  const day = (d: number) => new Date(today.getTime() + d * 864e5);
  const loans = [kid?.studentId, ...others.map((o) => o.id)].filter((x): x is string => !!x).slice(0, 4).map((studentId, i) => ({ studentId, copyId: copyIds[i]!, issuedOn: day(i === 0 ? -20 : -3 - i), dueOn: day(i === 0 ? -6 : 11 - i) }));
  for (const l of loans) {
    await prisma.bookLoan.create({ data: { organizationId: orgId, branchId, issuedBy: issuer, ...l } });
    await prisma.bookCopy.update({ where: { id: l.copyId }, data: { status: 'issued' } });
  }
  console.log(`  MAIN: library with ${titles.length} titles, ${loans.length} loans`);
}

/** M9 AI add-on on the main campus. The provider is chosen by env (mock in development, off in production until a key is set). */
async function seedAi(prisma: ReturnType<typeof createPrismaClient>, orgId: string, branchId: string) {
  await prisma.branchModule.upsert({ where: { branchId_moduleKey: { branchId, moduleKey: 'ai' } }, create: { organizationId: orgId, branchId, moduleKey: 'ai', enabled: true, source: 'addon' }, update: {} });
}

/** M8 payroll add-on on the main campus: the standard structure and a salary for every staff member. */
async function seedPayroll(prisma: ReturnType<typeof createPrismaClient>, orgId: string, branchId: string) {
  if (await prisma.salaryStructure.count({ where: { branchId } })) return;
  await prisma.branchModule.upsert({ where: { branchId_moduleKey: { branchId, moduleKey: 'payroll' } }, create: { organizationId: orgId, branchId, moduleKey: 'payroll', enabled: true, source: 'addon' }, update: { enabled: true, source: 'addon' } });
  const st = await prisma.salaryStructure.create({ data: { organizationId: orgId, branchId, name: 'Standard', components: DEFAULT_PAY_COMPONENTS as unknown as object[] } });
  const staff = await prisma.staff.findMany({ where: { branchId, status: 'active' } });
  await prisma.staffSalary.createMany({ data: staff.map((s) => ({ organizationId: orgId, branchId, staffId: s.id, structureId: st.id, monthlyBasic: BigInt((s.type === 'teaching' ? 18000 : 11000) + Math.floor(rand() * 8) * 1000) * 100n })) });
  console.log(`  MAIN: payroll for ${staff.length} staff`);
}

/** M8 transport add-on on the main campus: two buses, two Lucknow routes, the demo parent's children mapped. */
async function seedTransport(prisma: ReturnType<typeof createPrismaClient>, orgId: string, branchId: string) {
  if (await prisma.transportRoute.count({ where: { branchId } })) return;
  await prisma.branchModule.upsert({ where: { branchId_moduleKey: { branchId, moduleKey: 'transport' } }, create: { organizationId: orgId, branchId, moduleKey: 'transport', enabled: true, source: 'addon' }, update: { enabled: true, source: 'addon' } });
  const year = await prisma.academicYear.findFirstOrThrow({ where: { branchId, isCurrent: true } });
  const routes = [
    { name: 'Route 1 · Gomti Nagar', bus: { registration: 'UP32 KT 4521', capacity: 40, driverName: 'Shiv Prasad', driverMobile: '9000000101', attendantName: 'Ramesh Kumar', attendantMobile: '9000000102' },
      stops: [['Patrakar Puram', '07:05', '14:25', 26.8467, 80.9946, 6.5], ['Husaria Chauraha', '07:12', '14:18', 26.8529, 80.9894, 5], ['Lohia Path', '07:20', '14:10', 26.8601, 80.9706, 3]] as const },
    { name: 'Route 2 · Aliganj', bus: { registration: 'UP32 HN 7788', capacity: 32, driverName: 'Mohd. Irfan', driverMobile: '9000000103', attendantName: null, attendantMobile: null },
      stops: [['Kapoorthala', '07:00', '14:30', 26.8867, 80.9468, 8], ['Purania', '07:10', '14:20', 26.8935, 80.9362, 9.5], ['IT Chauraha', '07:22', '14:08', 26.8698, 80.9437, 4.5]] as const },
  ];
  const parent = await prisma.guardian.findMany({ where: { organizationId: orgId, mobile: '+916000000007' }, select: { id: true } });
  const mine = (await prisma.studentGuardian.findMany({ where: { guardianId: { in: parent.map((g) => g.id) } }, select: { studentId: true } })).map((x) => x.studentId);
  const others = (await prisma.enrolment.findMany({ where: { academicYearId: year.id, status: 'active', studentId: { notIn: mine } }, select: { studentId: true }, take: 60 })).map((x) => x.studentId);
  const riders = [...new Set([...mine, ...others])];
  for (const [ri, r] of routes.entries()) {
    const v = await prisma.vehicle.create({ data: { organizationId: orgId, branchId, ...r.bus } });
    const route = await prisma.transportRoute.create({
      data: { organizationId: orgId, branchId, name: r.name, vehicleId: v.id, stops: { create: r.stops.map(([name, pickupTime, dropTime, latitude, longitude, distanceKm], i) => ({ organizationId: orgId, order: i + 1, name, pickupTime, dropTime, latitude, longitude, distanceKm })) } },
      include: { stops: { orderBy: { order: 'asc' } } },
    });
    const mineHere = ri === 0 ? riders.filter((id) => mine.includes(id)) : [];
    const share = riders.filter((id) => !mine.includes(id)).filter((_, i) => i % 2 === ri).slice(0, ri === 0 ? 34 : 26);
    await prisma.studentTransport.createMany({
      data: [...mineHere, ...share].map((studentId, i) => {
        const stop = route.stops[i % route.stops.length]!;
        return { organizationId: orgId, branchId, academicYearId: year.id, studentId, routeId: route.id, pickupStopId: stop.id, dropStopId: stop.id };
      }),
      skipDuplicates: true,
    });
  }
  console.log('  MAIN: transport routes');
}

/** FR-WEB-01 demo website (published) and a few enquiries for the admissions inbox. */
async function seedSite(prisma: ReturnType<typeof createPrismaClient>, orgId: string, branchId: string, branchCode: string, branchName: string) {
  if (await prisma.websiteSite.findUnique({ where: { branchId } })) return;
  const city = branchCode === 'MAIN' ? 'Dwarka, New Delhi' : 'Noida';
  await prisma.websiteSite.create({
    data: {
      organizationId: orgId, branchId, slug: `greenvalley-${branchCode.toLowerCase()}`, published: true, publishedAt: new Date(), brandColor: '#0f766e',
      tagline: `CBSE school in ${city} · Nursery to Class 12`,
      about: `${branchName} is a co-educational CBSE school founded in 1998 by the Green Valley Education Trust. We believe every child learns best when they feel safe, curious and known by name.\n\nSmall classes, caring teachers and a balance of academics, sports and the arts help our students grow into confident young people.`,
      principalMessage: 'Dear parents, thank you for trusting us with your children. Our doors are always open: visit us, meet our teachers and see our classrooms in action.',
      facilities: ['Smart classrooms', 'Science and computer labs', 'Library with 12,000 books', 'Sports ground and indoor games', 'Music and dance studio', 'GPS-enabled school buses', 'CCTV and trained security', 'Infirmary with a full-time nurse'],
      admissionInfo: 'Admissions for 2027-28 are open for Nursery to Class 9 and Class 11.\nRegistration: April onwards. Interaction for Nursery to Class 2; entrance test for Class 3 and above.\nDocuments: birth certificate, previous report card, transfer certificate, APAAR ID (if available).',
      feeInfo: 'Fees are paid quarterly (April, July, October, January). Pay online by UPI, card or net banking, or at the school counter. Sibling concession available.',
      contactEmail: `office.${branchCode.toLowerCase()}@greenvalley.example`,
    },
  });
  await prisma.enquiry.createMany({
    data: [
      { childName: 'Aditi', classSought: 'Nursery', guardianName: 'Rohit Malik', mobile: '+916000900001', source: 'website', wantsVisit: true },
      { childName: 'Kabir', classSought: '6', guardianName: 'Shalini Rao', mobile: '+916000900002', source: 'google', stage: 'visit_scheduled' as const },
      { childName: 'Ira', classSought: '1', guardianName: 'Deepak Jain', mobile: '+916000900003', source: 'walk_in', stage: 'application' as const },
    ].map((e) => ({ ...e, organizationId: orgId, branchId })),
  });
}

/**
 * PRD 17.6 fees: heads, quarterly structures per class band, invoices for every student, and
 * payments so that most families are paid up and some are defaulters.
 */
async function seedFees(prisma: ReturnType<typeof createPrismaClient>, orgId: string, branchId: string, code: string) {
  if ((await prisma.feeHead.count({ where: { branchId } })) > 0) return;
  const year = await prisma.academicYear.findFirstOrThrow({ where: { branchId, isCurrent: true } });
  const heads = [
    { code: 'TUITION', name: 'Tuition fee', nameHi: 'शिक्षण शुल्क', kind: 'tuition' as const },
    { code: 'ADMISSION', name: 'Admission fee', nameHi: 'प्रवेश शुल्क', kind: 'admission' as const },
    { code: 'ANNUAL', name: 'Annual charges', nameHi: 'वार्षिक शुल्क', kind: 'annual' as const },
    { code: 'EXAM', name: 'Examination fee', nameHi: 'परीक्षा शुल्क', kind: 'exam' as const },
    { code: 'LAB', name: 'Lab and computer fee', nameHi: 'प्रयोगशाला एवं कंप्यूटर शुल्क', kind: 'lab' as const },
    { code: 'ACTIVITY', name: 'Activity fee', nameHi: 'गतिविधि शुल्क', kind: 'activity' as const },
    { code: 'TRANSPORT', name: 'Transport fee', nameHi: 'परिवहन शुल्क', kind: 'transport' as const },
    { code: 'FINE', name: 'Late fine and charges', nameHi: 'विलंब शुल्क', kind: 'fine' as const },
  ].map((h) => ({ ...h, id: uuidv7(), organizationId: orgId, branchId }));
  await prisma.feeHead.createMany({ data: heads });
  const head = (c: string) => heads.find((h) => h.code === c)!.id;
  await prisma.fineRule.create({ data: { organizationId: orgId, branchId, type: 'per_day', amount: 1000n, graceDays: 7, cap: 50_000n } });

  // Yearly tuition (₹) by class order: pre-primary 24k, primary 36k, middle 48k, senior 60k.
  const tuitionFor = (order: number) => (order <= 2 ? 24_000 : order <= 7 ? 36_000 : order <= 12 ? 48_000 : 60_000) * 100;
  const months = [4, 7, 10, 1];
  const marker = (await prisma.membership.findFirstOrThrow({ where: { organizationId: orgId, branchId, role: { key: 'accountant' } } }).catch(() => prisma.membership.findFirstOrThrow({ where: { organizationId: orgId, branchId, role: { key: 'principal' } } }))).id;
  const classes = await prisma.class.findMany({ where: { academicYearId: year.id }, include: { sections: { include: { enrolments: { where: { status: 'active' }, select: { studentId: true } } } } } });
  const today = new Date(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date()) + 'T00:00:00Z');
  const invoices: Prisma.InvoiceCreateManyInput[] = [];
  const lines: Prisma.InvoiceLineCreateManyInput[] = [];
  const payments: Prisma.PaymentCreateManyInput[] = [];
  const allocations: Prisma.PaymentAllocationCreateManyInput[] = [];
  const receipts: Prisma.ReceiptCreateManyInput[] = [];
  let invSeq = 1;
  let rcptSeq = 1;
  for (const cls of classes) {
    const tuition = tuitionFor(cls.order);
    const structureId = uuidv7();
    const insts = months.map((m, i) => ({ id: uuidv7(), name: `Q${i + 1}`, dueOn: new Date(Date.UTC(m >= 4 ? 2026 : 2027, m - 1, 10)), order: i + 1, lines: [
      { headId: head('TUITION'), amount: tuition / 4 },
      ...(i === 0 ? [{ headId: head('ANNUAL'), amount: 6_000_00 }, { headId: head('LAB'), amount: cls.order > 7 ? 3_000_00 : 1_500_00 }] : []),
      ...(i === 1 || i === 3 ? [{ headId: head('EXAM'), amount: 1_000_00 }] : []),
    ] }));
    await prisma.feeStructure.create({
      data: {
        id: structureId, organizationId: orgId, branchId, academicYearId: year.id, classId: cls.id, name: 'Quarterly fees', plan: 'quarterly',
        installments: { create: insts.map((i) => ({ id: i.id, organizationId: orgId, name: i.name, dueOn: i.dueOn, order: i.order, lines: { create: i.lines.map((l) => ({ organizationId: orgId, headId: l.headId, amount: BigInt(l.amount) })) } })) },
      },
    });
    const studentIds = cls.sections.flatMap((s) => s.enrolments.map((e) => e.studentId));
    await prisma.studentFeePlan.createMany({ data: studentIds.map((studentId) => ({ organizationId: orgId, studentId, structureId, assignedBy: marker })) });
    for (const studentId of studentIds) {
      const payer = rand();
      for (const inst of insts) {
        const id = uuidv7();
        const subtotal = inst.lines.reduce((t, l) => t + l.amount, 0);
        const pastDue = inst.dueOn < today;
        // 75% of families pay on time, 15% pay late or partly, 10% are defaulters.
        const paid = !pastDue ? (payer < 0.2 && inst.order === 3 ? subtotal : 0) : payer < 0.75 ? subtotal : payer < 0.9 ? (inst.order === 1 ? subtotal : Math.floor(subtotal / 2)) : 0;
        const balance = subtotal - paid;
        invoices.push({
          id, organizationId: orgId, branchId, academicYearId: year.id, studentId, structureId, installmentId: inst.id,
          number: `INV/${code}/${year.name}/${String(invSeq++).padStart(6, '0')}`, title: inst.name, dueOn: inst.dueOn,
          subtotal: BigInt(subtotal), total: BigInt(subtotal), paid: BigInt(paid), balance: BigInt(balance),
          status: balance === 0 ? 'paid' : pastDue ? 'overdue' : paid > 0 ? 'partially_paid' : 'due',
        });
        for (const l of inst.lines) lines.push({ organizationId: orgId, invoiceId: id, headId: l.headId, name: heads.find((h) => h.id === l.headId)!.name, amount: BigInt(l.amount) });
        if (paid > 0) {
          const paymentId = uuidv7();
          const receivedOn = new Date(Math.min(today.getTime() - 864e5, inst.dueOn.getTime() + Math.floor(rand() * 20 - 10) * 864e5));
          const mode = pick(['cash', 'cash', 'upi', 'online', 'online', 'cheque', 'bank_transfer'] as const);
          payments.push({ id: paymentId, organizationId: orgId, branchId, studentId, amount: BigInt(paid), mode, status: 'success', idempotencyKey: `seed:${paymentId}`, receivedOn, ...(mode === 'cheque' ? { chequeNo: String(100000 + Math.floor(rand() * 899999)), chequeBank: pick(['SBI', 'HDFC Bank', 'PNB', 'ICICI Bank']), chequeStatus: 'cleared' } : {}), ...(mode === 'online' ? { gateway: 'mock', gatewayPaymentId: `pay_seed_${paymentId.slice(-12)}`, settledAt: receivedOn } : {}) });
          allocations.push({ organizationId: orgId, paymentId, invoiceId: id, amount: BigInt(paid) });
          receipts.push({ organizationId: orgId, branchId, paymentId, number: `RCPT/${code}/2026-27/${String(rcptSeq++).padStart(5, '0')}`, verifyToken: `seed${paymentId.replace(/-/g, '').slice(-20)}`, issuedAt: receivedOn });
        }
      }
    }
  }
  for (const part of chunk(invoices, 2000)) await prisma.invoice.createMany({ data: part });
  for (const part of chunk(lines, 5000)) await prisma.invoiceLine.createMany({ data: part });
  for (const part of chunk(payments, 2000)) await prisma.payment.createMany({ data: part });
  for (const part of chunk(allocations, 5000)) await prisma.paymentAllocation.createMany({ data: part });
  for (const part of chunk(receipts, 5000)) await prisma.receipt.createMany({ data: part });
  await prisma.sequence.createMany({
    data: [
      { organizationId: orgId, branchId, key: 'invoice', period: year.name, nextValue: invSeq },
      { organizationId: orgId, branchId, key: 'receipt', period: '2026-27', nextValue: rcptSeq },
    ],
  });
  console.log(`  ${code}: ${invoices.length} invoices, ${payments.length} payments`);
}

main().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});

/** FR-EXM demo: CBSE schemes for classes 1–12 and Term 1 marks (submitted), grades and remarks. */
async function seedExams(prisma: ReturnType<typeof createPrismaClient>, orgId: string, branchId: string, code: string) {
  const year = await prisma.academicYear.findFirstOrThrow({ where: { branchId, isCurrent: true } });
  if ((await prisma.assessmentScheme.count({ where: { academicYearId: year.id } })) > 0) return;
  const main = await prisma.gradeScale.upsert({ where: { branchId_name: { branchId, name: 'CBSE 8-point' } }, create: { organizationId: orgId, branchId, name: 'CBSE 8-point', bands: CBSE_8_POINT as object }, update: {} });
  const co = await prisma.gradeScale.upsert({ where: { branchId_name: { branchId, name: 'Co-scholastic 3-point' } }, create: { organizationId: orgId, branchId, name: 'Co-scholastic 3-point', bands: CO_SCHOLASTIC_3_POINT as object }, update: {} });
  const principal = await prisma.membership.findFirstOrThrow({ where: { organizationId: orgId, branchId, role: { key: 'principal' } }, select: { userId: true } });
  const classes = await prisma.class.findMany({ where: { academicYearId: year.id }, include: { subjects: { include: { subject: true } }, sections: { include: { enrolments: { where: { status: 'active' }, select: { studentId: true } } } } } });
  const REMARKS = ['Attentive in class and completes work on time.', 'Shows steady progress; should read more at home.', 'Curious learner who asks good questions.', 'Needs to practise written work regularly.', 'Works well with classmates and participates actively.'];
  let marksCount = 0;
  for (const preset of SCHEME_PRESETS) {
    const cls = classes.filter((c) => preset.classes.includes(c.name));
    if (!cls.length) continue;
    const scheme = await prisma.assessmentScheme.create({ data: { organizationId: orgId, branchId, academicYearId: year.id, name: preset.name, preset: preset.key, gradeScaleId: main.id, coScholasticScaleId: co.id, blocks: preset.blocks } });
    await prisma.assessmentSchemeClass.createMany({ data: cls.map((c) => ({ organizationId: orgId, schemeId: scheme.id, classId: c.id })) });
    for (const [ti, t] of preset.terms.entries()) {
      const term = await prisma.term.create({ data: { organizationId: orgId, branchId, schemeId: scheme.id, name: t.name, order: ti + 1, weightage: t.weightage } });
      for (const [ei, e] of t.exams.entries()) {
        const exam = await prisma.exam.create({ data: { organizationId: orgId, branchId, schemeId: scheme.id, termId: term.id, name: e.name, order: ei + 1, weightage: e.weightage, maxMarks: e.maxMarks } });
        const marks: Prisma.MarkCreateManyInput[] = [];
        const sheets: Prisma.MarksSheetCreateManyInput[] = [];
        for (const c of cls) {
          for (const cs of c.subjects.filter((x) => x.subject.type !== 'co_scholastic')) {
            const es = await prisma.examSubject.create({ data: { organizationId: orgId, branchId, examId: exam.id, classId: c.id, subjectId: cs.subjectId, maxMarks: e.maxMarks } });
            if (ti !== 0) continue; // Term 1 is done; Term 2 is still ahead.
            for (const sec of c.sections) {
              sheets.push({ organizationId: orgId, branchId, examSubjectId: es.id, sectionId: sec.id, status: 'submitted', submittedBy: principal.userId, submittedAt: new Date() });
              for (const en of sec.enrolments) {
                const ability = 0.45 + (parseInt(en.studentId.slice(-4), 16) % 50) / 100; // stable per student: 45–94%
                const r = rand();
                if (r < 0.015) { marks.push({ organizationId: orgId, branchId, examSubjectId: es.id, studentId: en.studentId, sectionId: sec.id, code: 'AB', enteredBy: principal.userId }); continue; }
                const pct = Math.min(1, Math.max(0.1, ability + (rand() - 0.5) * 0.25));
                marks.push({ organizationId: orgId, branchId, examSubjectId: es.id, studentId: en.studentId, sectionId: sec.id, value: Math.round(pct * e.maxMarks * 2) / 2, enteredBy: principal.userId });
              }
            }
          }
        }
        for (const part of chunk(marks, 5000)) await prisma.mark.createMany({ data: part });
        if (sheets.length) await prisma.marksSheet.createMany({ data: sheets });
        marksCount += marks.length;
      }
      if (ti === 0) {
        const grades: Prisma.CoScholasticGradeCreateManyInput[] = [];
        const remarks: Prisma.RemarkCreateManyInput[] = [];
        for (const c of cls) {
          for (const sec of c.sections) {
            for (const en of sec.enrolments) {
              for (const cs of c.subjects.filter((x) => x.subject.type === 'co_scholastic')) grades.push({ organizationId: orgId, branchId, termId: term.id, studentId: en.studentId, subjectId: cs.subjectId, grade: rand() < 0.6 ? 'A' : rand() < 0.85 ? 'B' : 'C', enteredBy: principal.userId });
              remarks.push({ organizationId: orgId, branchId, termId: term.id, studentId: en.studentId, kind: 'teacher', text: pick(REMARKS), enteredBy: principal.userId });
            }
          }
        }
        for (const part of chunk(grades, 5000)) await prisma.coScholasticGrade.createMany({ data: part });
        for (const part of chunk(remarks, 5000)) await prisma.remark.createMany({ data: part });
      }
    }
  }
  console.log(`  ${code}: exam schemes and ${marksCount} Term 1 marks`);
}

/** FR-TTB-01 demo: a 10-period day (Mon–Sat) and a timetable for every section, without teacher clashes. */
async function seedTimetable(prisma: ReturnType<typeof createPrismaClient>, orgId: string, branchId: string) {
  const year = await prisma.academicYear.findFirstOrThrow({ where: { branchId, isCurrent: true } });
  if (await prisma.bellSchedule.count({ where: { academicYearId: year.id } })) return;
  const schedule = await prisma.bellSchedule.create({ data: { organizationId: orgId, branchId, academicYearId: year.id, name: 'Regular', days: [1, 2, 3, 4, 5, 6] } });
  const defs: Array<[string, string, string, boolean]> = [['P1', '08:00', '08:40', false], ['P2', '08:40', '09:20', false], ['P3', '09:20', '10:00', false], ['Break', '10:00', '10:20', true], ['P4', '10:20', '11:00', false], ['P5', '11:00', '11:40', false], ['P6', '11:40', '12:20', false], ['Lunch', '12:20', '12:50', true], ['P7', '12:50', '13:30', false], ['P8', '13:30', '14:10', false]];
  const periods = [];
  for (const [i, [name, startTime, endTime, isBreak]] of defs.entries()) periods.push(await prisma.period.create({ data: { organizationId: orgId, branchId, scheduleId: schedule.id, order: i + 1, name, startTime, endTime, isBreak } }));
  const teaching = periods.filter((p) => !p.isBreak);
  const sections = await prisma.section.findMany({ where: { academicYearId: year.id }, include: { class: { include: { subjects: { include: { subject: true } } } }, assignments: true } });
  const busy = new Set<string>();
  const rows: Prisma.TimetableSlotCreateManyInput[] = [];
  for (const [si, sec] of sections.entries()) {
    const subjects = sec.class.subjects.map((cs) => cs.subject).sort((a, b) => a.code.localeCompare(b.code));
    if (!subjects.length) continue;
    for (const day of [1, 2, 3, 4, 5, 6]) {
      for (const [pi, period] of teaching.entries()) {
        const sub = subjects[(pi + day + si) % subjects.length]!;
        const teacher = sec.assignments.find((a) => a.subjectId === sub.id)?.membershipId ?? null;
        const key = teacher ? `${teacher}:${day}:${period.id}` : '';
        const free = teacher && !busy.has(key);
        if (free) busy.add(key);
        rows.push({ organizationId: orgId, branchId, academicYearId: year.id, sectionId: sec.id, day, periodId: period.id, subjectId: sub.id, teacherMembershipId: free ? teacher : null, room: sec.room });
      }
    }
  }
  for (const part of chunk(rows, 5000)) await prisma.timetableSlot.createMany({ data: part });
}
