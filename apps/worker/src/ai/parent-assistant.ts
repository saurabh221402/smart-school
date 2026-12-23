import { attendancePct, type AttendanceStatus, isoDate, resolveSetting, todayIn } from '@smartschool/contracts';
import { openAction, settingLayers, type Tx } from '@smartschool/db';
import { t } from '@smartschool/i18n';
import type { AiMessage, AiToolResult, Providers } from '@smartschool/providers';

const SYSTEM = `You are a school's WhatsApp assistant for parents in India. You answer questions about the parent's own children only, using the tools provided: fees due, homework, and attendance.
Rules:
- Use only facts from tool results. Never guess amounts, dates or homework.
- If the question is about anything else (complaints, leave, admissions, certificates, transport, teachers, or something the tools cannot answer), reply exactly with [ESCALATE] and nothing else.
- If the parent has more than one child and the question does not say which, answer for all of them.
- Reply in the parent's language (English or Hindi), in at most 5 short lines suitable for WhatsApp. Use ₹ with Indian number formatting.
- When fees are due, end with the payment link from the tool result.`;

const MAX_ROUNDS = 4;
const PER_NUMBER_DAILY = 20;
const obj = (properties: Record<string, unknown>) => ({ type: 'object', properties, additionalProperties: false });
const CHILD = { child: { type: 'string', description: "Child's first name; omit for all children" } };
const rupees = (paise: number) => `₹${Math.round(paise / 100).toLocaleString('en-IN')}`;

interface Child { id: string; firstName: string; branchId: string; sectionId: string | null; section: string | null }

/**
 * FR-AI-04: answers a parent's WhatsApp question from their own children's data (identity = the
 * registered mobile that sent it). Unsure → the question goes to the office inbox and the parent is told.
 * Runs inside the school's tenant transaction (outbox dispatch), so RLS limits it to that school.
 */
export async function answerParent(tx: Tx, providers: Providers, appUrl: string, ev: { organizationId: string; mobile: string; text: string; guardianId: string }): Promise<{ reply: string; escalated: boolean; tools: string[] } | null> {
  const guardian = await tx.guardian.findFirst({ where: { id: ev.guardianId, mobile: ev.mobile }, include: { students: { include: { student: { include: { enrolments: { where: { status: 'active' }, include: { section: { include: { class: true } } }, take: 1 } } } } } } });
  if (!guardian) return null;
  const kids: Child[] = guardian.students.filter((l) => l.student.status === 'active').map((l) => {
    const en = l.student.enrolments[0];
    return { id: l.student.id, firstName: l.student.firstName, branchId: l.student.branchId, sectionId: en?.sectionId ?? null, section: en ? `${en.section.class.name}-${en.section.name}` : null };
  });
  if (!kids.length) return null;
  const branchId = kids[0]!.branchId;
  const lang = guardian.preferredLanguage;
  const branch = await tx.branch.findUniqueOrThrow({ where: { id: branchId }, select: { name: true, timezone: true } });
  const today = todayIn(branch.timezone);
  const since = new Date(`${isoDate(today)}T00:00:00+05:30`);
  const limit = resolveSetting('ai.dailyLimit', await settingLayers(tx, ev.organizationId, branchId)) as number;
  const [branchUsed, numberUsed] = await Promise.all([
    tx.aiUsage.count({ where: { branchId, createdAt: { gte: since } } }),
    tx.aiUsage.count({ where: { branchId, purpose: 'parent', question: { startsWith: `${guardian.id}:` }, createdAt: { gte: since } } }),
  ]);
  if (branchUsed >= limit || numberUsed >= PER_NUMBER_DAILY) return { reply: t(lang, 'assistant.busy', { school: branch.name }), escalated: false, tools: [] };

  const pick = (input: Record<string, unknown>) => {
    const name = typeof input.child === 'string' ? input.child.trim().toLowerCase() : '';
    const found = name ? kids.filter((k) => k.firstName.toLowerCase().startsWith(name)) : [];
    return found.length ? found : kids;
  };
  const tools: Record<string, (input: Record<string, unknown>) => Promise<unknown>> = {
    child_fees: async (input) => Promise.all(pick(input).map(async (k) => {
      const invoices = await tx.invoice.findMany({ where: { studentId: k.id, status: { in: ['due', 'overdue', 'partially_paid'] } }, orderBy: { dueOn: 'asc' }, take: 6 });
      const due = invoices.reduce((s, i) => s + Number(i.balance), 0);
      return { child: k.firstName, totalDue: rupees(due), invoices: invoices.map((i) => ({ title: i.title, dueOn: isoDate(i.dueOn), balance: rupees(Number(i.balance)), overdue: i.dueOn < today })), payLink: due > 0 ? `${appUrl}/pay?student=${k.id}` : null };
    })),
    child_homework: async (input) => Promise.all(pick(input).map(async (k) => {
      if (!k.sectionId) return { child: k.firstName, homework: [] };
      const hw = await tx.homework.findMany({ where: { sectionId: k.sectionId, archivedAt: null, OR: [{ assignedOn: today }, { dueOn: { gte: today } }] }, orderBy: { dueOn: 'asc' }, take: 8 });
      const subjects = await tx.subject.findMany({ where: { id: { in: hw.map((h) => h.subjectId) } }, select: { id: true, name: true } });
      return { child: k.firstName, today: isoDate(today), homework: hw.map((h) => ({ subject: subjects.find((x) => x.id === h.subjectId)?.name ?? '', title: h.title, details: h.details?.slice(0, 200) ?? null, assignedOn: isoDate(h.assignedOn), dueOn: isoDate(h.dueOn) })) };
    })),
    child_attendance: async (input) => Promise.all(pick(input).map(async (k) => {
      const monthStart = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1));
      const marks = await tx.attendanceMark.findMany({ where: { studentId: k.id, session: { slot: 'day', date: { gte: monthStart, lte: today } } }, include: { session: { select: { date: true } } } });
      const counts: Partial<Record<AttendanceStatus, number>> = {};
      for (const m of marks) counts[m.status as AttendanceStatus] = (counts[m.status as AttendanceStatus] ?? 0) + 1;
      const todayMark = marks.find((m) => m.session.date.getTime() === today.getTime());
      return { child: k.firstName, today: todayMark ? todayMark.status : 'not marked yet', thisMonthPercent: attendancePct(counts), daysMarkedThisMonth: marks.length, absentThisMonth: counts.absent ?? 0 };
    })),
  };
  const toolDefs = [
    { name: 'child_fees', description: "Fees due for the parent's children: each pending instalment, total due and a payment link.", input_schema: obj(CHILD) },
    { name: 'child_homework', description: "Homework set today and homework still due for the parent's children.", input_schema: obj(CHILD) },
    { name: 'child_attendance', description: "Today's attendance and this month's attendance % for the parent's children.", input_schema: obj(CHILD) },
  ];

  const context = `Parent: ${guardian.name.split(' ')[0]}. Children: ${kids.map((k) => `${k.firstName} (${k.section ?? 'no section'})`).join(', ')}. School: ${branch.name}. Today: ${isoDate(today)}. Preferred language: ${lang === 'hi' ? 'Hindi' : 'English'}.`;
  const messages: AiMessage[] = [{ role: 'user', content: `${context}\n\nQuestion: ${ev.text}` }];
  const used: string[] = [];
  let input = 0;
  let output = 0;
  let model = providers.ai.key;
  let reply = '';
  for (let round = 0; round < MAX_ROUNDS; round++) {
    const res = await providers.ai.complete({ purpose: 'parent', system: SYSTEM, messages, tools: toolDefs, maxTokens: 1500, effort: 'low' });
    input += res.usage.inputTokens;
    output += res.usage.outputTokens;
    model = res.model;
    if (res.stopReason === 'refusal') break;
    if (!res.toolCalls.length) {
      reply = res.text;
      break;
    }
    messages.push({ role: 'assistant', content: res.rawAssistant });
    const results: AiToolResult[] = [];
    for (const call of res.toolCalls) {
      const fn = tools[call.name];
      used.push(call.name);
      results.push(fn ? { type: 'tool_result', tool_use_id: call.id, content: JSON.stringify(await fn(call.input)) } : { type: 'tool_result', tool_use_id: call.id, content: 'unknown tool', is_error: true });
    }
    messages.push({ role: 'user', content: results });
  }
  // Unsure (no data used, an explicit escalation, or nothing to say): hand it to the office.
  const escalated = !used.length || !reply || reply.includes('[ESCALATE]');
  if (escalated) {
    await openAction(tx, { organizationId: ev.organizationId, branchId, type: 'parent_question', entityType: 'guardian', entityId: guardian.id, dedupeKey: `parent_q:${guardian.id}:${Date.now()}`, assigneeRole: 'branch_admin', payload: { guardian: guardian.name, question: ev.text.slice(0, 300), children: kids.map((k) => k.firstName).join(', ') } });
    reply = t(lang, 'assistant.escalated', { school: branch.name });
  }
  await tx.aiUsage.create({ data: { organizationId: ev.organizationId, branchId, purpose: 'parent', question: `${guardian.id}:${ev.text.slice(0, 200)}`, tools: used, inputTokens: input, outputTokens: output, model, outcome: escalated ? 'unknown' : 'ok' } });
  return { reply, escalated, tools: used };
}
