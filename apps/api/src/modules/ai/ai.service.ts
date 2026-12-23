import { Inject, Injectable, Logger } from '@nestjs/common';
import { INSIGHT_AREAS, INSIGHT_TONES, type Insight, isoDate, redactContacts, resolveSetting, todayIn, type zAsk, type zNoticeDraft, type zPaperDraft, type zPaperSave, type zRemarkDrafts } from '@smartschool/contracts';
import { type Tx, settingLayers, termResults } from '@smartschool/db';
import type { AiMessage, AiPurpose, AiResponse, AiToolResult, Providers } from '@smartschool/providers';
import type { z } from 'zod';
import { AuditService } from '../../common/audit/audit.service';
import { requireBranch } from '../../common/auth/principal.decorator';
import type { Principal } from '../../common/context/request-context';
import { Db } from '../../common/db/db.service';
import { AppError, notFound } from '../../common/errors/app-error';
import { PROVIDERS } from '../providers/providers.module';
import { AnalyticsService } from '../analytics/analytics.service';
import { AiTools, type ToolTable } from './ai-tools';

const MAX_ROUNDS = 5;

/** Stable instructions (cached with the tools). Per-request facts go in the user turn. */
const ASK_SYSTEM = `You answer questions from school staff (owners, principals, accountants, teachers) about their school in India, using only the report tools provided.

Rules:
- Every number in your answer must come from a tool result in this conversation. Never estimate or invent figures, names or dates.
- If no tool can answer the question, reply that you don't know, in one sentence, and list in a short line what you can answer (fees due and collected, defaulters, attendance, chronic absence, student numbers, admissions, fee risk) - only for the tools you have.
- Reply in the language of the question (English or Hindi). Use Indian number formatting for rupees (₹1,25,000).
- Keep it short: one to three sentences with the key figures, then name the filters you used (dates, class, bucket). The full table is shown to the user separately, so do not repeat whole tables.
- Tool results contain only what this user may see; do not speculate about data outside them.
- Contact details are removed on purpose; never ask for them.`;

const REMARKS_SYSTEM = `You draft short report-card remarks for Indian school students for their class teacher to review and edit.
Each remark: two sentences, at most 45 words, warm and specific, based only on the marks and attendance given. Mention one strength and one concrete next step. Never mention fees, family, health, caste or religion, and never compare students. Use the student's first name. Write in the requested language.`;

const PAPER_SYSTEM = `You draft question papers for Indian schools (CBSE/state boards) for a teacher to edit before use.
Follow the blueprint exactly: one section per blueprint row, in order, with exactly that many questions and those marks. Questions must cover only the listed chapters, suit the class level and difficulty, and be clear and unambiguous. MCQs include four options (a)-(d) inside the question text. Give a concise model answer for every question. Write in the requested language.`;

const INSIGHTS_SYSTEM = `You help the owner or principal of an Indian school read their weekly analytics.
From the data given (weekly attendance %, fee collection and overdue, fee ageing buckets, admissions funnel, latest exam results by class and subject), write 3 to 5 short observations a busy owner should know.
Rules: every number must come from the data; compare the latest week with earlier weeks; prefer what changed or needs action; no generic advice. Headline under 12 words, detail one or two sentences with the figures and a concrete next step when tone is "act". Use Indian rupee formatting (₹1,25,000). tone: good (improving), watch (slipping), act (needs action now). Write in the requested language.`;

const NOTICE_SYSTEM = `You draft school notices for Indian schools from a short brief by the office. Output a clear title (under 12 words) and a body of at most 120 words: polite, plain, with the date, time, place and what parents must do if the brief gives them. Never invent facts (dates, fees, names) that are not in the brief. Write in the requested language. The school will review and edit before sending.`;

/** M9 AI features over the AiProvider: Ask (FR-AI-01), remark drafts (FR-EXM-08), question papers (FR-AI-05). */
@Injectable()
export class AiService {
  private readonly logger = new Logger(AiService.name);

  constructor(
    private readonly db: Db,
    private readonly audit: AuditService,
    private readonly tools: AiTools,
    private readonly analytics: AnalyticsService,
    @Inject(PROVIDERS) private readonly providers: Providers,
  ) {}

  /** Daily cap (setting ai.dailyLimit) per branch, or for the organization when working across all branches; 0 means off. */
  private async checkLimit(tx: Tx, p: Principal) {
    const branchId = p.branchId ?? null;
    if (this.providers.ai.key === 'off') throw new AppError('CONFLICT', { reason: 'ai_not_configured' });
    const limit = resolveSetting('ai.dailyLimit', await settingLayers(tx, p.organizationId, branchId)) as number;
    const since = new Date(`${isoDate(todayIn())}T00:00:00+05:30`);
    const used = await tx.aiUsage.count({ where: { organizationId: p.organizationId, branchId, createdAt: { gte: since }, outcome: { not: 'limit' } } });
    if (used >= limit) throw new AppError('RATE_LIMITED', { reason: 'ai_daily_limit', limit });
  }

  private async record(tx: Tx, p: Principal, purpose: AiPurpose, usage: { inputTokens: number; outputTokens: number; model: string }, extra: { question?: string; tools?: string[]; outcome?: string } = {}) {
    await tx.aiUsage.create({
      data: { organizationId: p.organizationId, branchId: p.branchId, membershipId: p.membershipId, purpose, question: extra.question?.slice(0, 500) ?? null, tools: extra.tools ?? [], inputTokens: usage.inputTokens, outputTokens: usage.outputTokens, model: usage.model, outcome: extra.outcome ?? 'ok' },
    });
  }

  private async call(req: Parameters<Providers['ai']['complete']>[0]): Promise<AiResponse> {
    try {
      return await this.providers.ai.complete(req);
    } catch (e) {
      this.logger.error({ err: (e as Error).message, purpose: req.purpose }, 'ai provider error');
      throw new AppError('CONFLICT', { reason: (e as Error).message === 'ai_not_configured' ? 'ai_not_configured' : 'ai_unavailable' });
    }
  }

  // ───────────── FR-AI-01 Ask ─────────────

  async ask(p: Principal, input: z.infer<typeof zAsk>) {
    const tx = this.db.tx;
    await this.checkLimit(tx, p);
    const available = this.tools.available(p);
    const [branch, org] = await Promise.all([
      tx.branch.findUniqueOrThrow({ where: { id: requireBranch(p) }, select: { name: true, timezone: true } }),
      tx.organization.findUniqueOrThrow({ where: { id: p.organizationId }, select: { name: true } }),
    ]);
    const context = `Context: school "${org.name}", branch "${branch.name}", today ${isoDate(todayIn(branch.timezone))}, the user is a ${p.baseRoleKey}.`;
    const messages: AiMessage[] = [];
    input.history.forEach((h, i) => {
      messages.push({ role: 'user', content: i === 0 ? `${context}\n\n${h.question}` : h.question });
      messages.push({ role: 'assistant', content: [{ type: 'text', text: h.answer }] });
    });
    messages.push({ role: 'user', content: messages.length ? input.question : `${context}\n\n${input.question}` });

    const tables: ToolTable[] = [];
    const used: Array<{ name: string; filters: string }> = [];
    const usage = { inputTokens: 0, outputTokens: 0, model: this.providers.ai.key };
    let answer = '';
    let outcome = 'ok';
    for (let round = 0; round < MAX_ROUNDS; round++) {
      const res = await this.call({ purpose: 'ask', system: ASK_SYSTEM, messages, tools: available.map(({ name, description, input_schema }) => ({ name, description, input_schema })), maxTokens: 4000, effort: 'medium' });
      usage.inputTokens += res.usage.inputTokens;
      usage.outputTokens += res.usage.outputTokens;
      usage.model = res.model;
      if (res.stopReason === 'refusal') {
        outcome = 'refused';
        break;
      }
      if (!res.toolCalls.length) {
        answer = res.text;
        break;
      }
      messages.push({ role: 'assistant', content: res.rawAssistant });
      const results: AiToolResult[] = [];
      for (const call of res.toolCalls) {
        try {
          const t = await this.tools.run(p, call.name, call.input);
          tables.push(t);
          used.push({ name: call.name, filters: t.filters });
          results.push({ type: 'tool_result', tool_use_id: call.id, content: redactContacts(JSON.stringify({ title: t.title, filters: t.filters, columns: t.columns, rows: t.rows, truncated: t.truncated ?? false })) });
        } catch (e) {
          results.push({ type: 'tool_result', tool_use_id: call.id, content: `Error: ${(e as Error).message === 'tool_not_allowed' ? 'this report is not available to this user' : 'the report could not be produced'}`, is_error: true });
        }
      }
      messages.push({ role: 'user', content: results });
    }
    if (!used.length && outcome === 'ok') outcome = 'unknown';
    await this.record(tx, p, 'ask', usage, { question: input.question, tools: used.map((u) => u.name), outcome });
    return { answer: answer || null, outcome, tables, toolsUsed: used };
  }

  async history(p: Principal) {
    const rows = await this.db.tx.aiUsage.findMany({ where: { membershipId: p.membershipId, purpose: 'ask' }, orderBy: { createdAt: 'desc' }, take: 20, select: { question: true, tools: true, outcome: true, createdAt: true } });
    return rows;
  }

  // ───────────── FR-EXM-08 remark drafts ─────────────

  private async sectionForRemarks(tx: Tx, p: Principal, sectionId: string) {
    const section = await tx.section.findFirst({ where: { id: sectionId, branchId: requireBranch(p) }, include: { class: true } });
    if (!section) throw notFound('section');
    if (p.permissions.get('ai.remarks') === 'A' && !(await tx.teacherAssignment.findFirst({ where: { membershipId: p.membershipId, sectionId, isClassTeacher: true } }))) throw notFound('section');
    return section;
  }

  /** Drafts only: they reach the report card when the class teacher saves them as remarks. */
  async draftRemarks(p: Principal, input: z.infer<typeof zRemarkDrafts>) {
    const tx = this.db.tx;
    await this.checkLimit(tx, p);
    const section = await this.sectionForRemarks(tx, p, input.sectionId);
    const term = await tx.term.findFirst({ where: { id: input.termId } });
    if (!term) throw notFound('term');
    const results = await termResults(tx, { termId: input.termId, classId: section.classId, sectionIds: [section.id] });
    const students = results.students.map((s) => {
      const subs = s.subjects.filter((x) => x.percent !== null).sort((a, b) => b.percent! - a.percent!);
      return { id: s.studentId, name: s.name.split(' ')[0] ?? s.name, percent: s.percent, grade: s.grade, strongest: subs.slice(0, 2).map((x) => `${x.name} ${x.percent}%`), weakest: subs.slice(-2).reverse().map((x) => `${x.name} ${x.percent}%`), attendance: s.attendance.pct };
    });
    if (!students.length) throw new AppError('VALIDATION_FAILED', { reason: 'no_students' });
    const res = await this.call({
      purpose: 'remarks', system: REMARKS_SYSTEM, maxTokens: 16000, effort: 'medium',
      messages: [{ role: 'user', content: `Language: ${input.language === 'hi' ? 'Hindi' : 'English'}. Tone: ${input.tone}. Class ${results.className}, ${results.term.name}.\nData: ${JSON.stringify({ students })}` }],
      jsonSchema: { type: 'object', properties: { remarks: { type: 'array', items: { type: 'object', properties: { studentId: { type: 'string' }, remark: { type: 'string' } }, required: ['studentId', 'remark'], additionalProperties: false } } }, required: ['remarks'], additionalProperties: false },
    });
    await this.record(tx, p, 'remarks', { ...res.usage, model: res.model }, { tools: [], outcome: res.stopReason === 'refusal' ? 'refused' : 'ok' });
    let parsed: { remarks: Array<{ studentId: string; remark: string }> } = { remarks: [] };
    try {
      parsed = JSON.parse(res.text) as typeof parsed;
    } catch {
      throw new AppError('CONFLICT', { reason: 'ai_unavailable' });
    }
    const ids = new Set(students.map((s) => s.id));
    const drafts = parsed.remarks.filter((r) => ids.has(r.studentId) && r.remark?.trim()).map((r) => ({ studentId: r.studentId, text: r.remark.trim().slice(0, 600) }));
    for (const d of drafts) {
      await tx.aiRemarkDraft.upsert({
        where: { termId_studentId: { termId: input.termId, studentId: d.studentId } },
        create: { organizationId: p.organizationId, branchId: section.branchId, termId: input.termId, studentId: d.studentId, text: d.text, createdBy: p.membershipId },
        update: { text: d.text, createdBy: p.membershipId },
      });
    }
    return { drafts, missing: students.length - drafts.length };
  }

  async remarkDrafts(p: Principal, termId: string, sectionId: string) {
    const tx = this.db.tx;
    await this.sectionForRemarks(tx, p, sectionId);
    const enrolled = await tx.enrolment.findMany({ where: { sectionId, status: 'active' }, select: { studentId: true } });
    const rows = await tx.aiRemarkDraft.findMany({ where: { termId, studentId: { in: enrolled.map((e) => e.studentId) } } });
    return rows.map((r) => ({ studentId: r.studentId, text: r.text, updatedAt: r.updatedAt }));
  }

  // ───────────── R4 AI analytics: insights over the chairman view ─────────────

  /** Three to five plain-language observations from the same numbers the analytics page shows (no names leave). */
  async insights(p: Principal, language: string): Promise<{ insights: Insight[] }> {
    const tx = this.db.tx;
    await this.checkLimit(tx, p);
    const view = await this.analytics.chairman(p, 'weeks');
    const data = { period: view.period, series: view.series, ageing: view.ageing, funnel: view.funnel, results: view.results };
    const res = await this.call({
      purpose: 'insights', system: INSIGHTS_SYSTEM, maxTokens: 6000, effort: 'medium',
      messages: [{ role: 'user', content: `Language: ${language === 'hi' ? 'Hindi' : 'English'}. Money is in paise (divide by 100 for rupees).\nData: ${JSON.stringify(data)}` }],
      jsonSchema: {
        type: 'object', additionalProperties: false, required: ['insights'],
        properties: { insights: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['headline', 'detail', 'tone', 'area'], properties: { headline: { type: 'string' }, detail: { type: 'string' }, tone: { type: 'string', enum: [...INSIGHT_TONES] }, area: { type: 'string', enum: [...INSIGHT_AREAS] } } } } },
      },
    });
    await this.record(tx, p, 'insights', { ...res.usage, model: res.model }, { outcome: res.stopReason === 'refusal' ? 'refused' : 'ok' });
    try {
      const parsed = JSON.parse(res.text) as { insights: Insight[] };
      return { insights: parsed.insights.filter((i) => INSIGHT_AREAS.includes(i.area) && INSIGHT_TONES.includes(i.tone)).slice(0, 5).map((i) => ({ ...i, headline: i.headline.slice(0, 140), detail: i.detail.slice(0, 400) })) };
    } catch {
      throw new AppError('CONFLICT', { reason: 'ai_unavailable' });
    }
  }

  // ───────────── R4 AI drafting: notices ─────────────

  async draftNotice(p: Principal, input: z.infer<typeof zNoticeDraft>) {
    const tx = this.db.tx;
    await this.checkLimit(tx, p);
    const brief = redactContacts(input.brief);
    const res = await this.call({
      purpose: 'notice', system: NOTICE_SYSTEM, maxTokens: 3000, effort: 'low',
      messages: [{ role: 'user', content: `Language: ${input.language === 'hi' ? 'Hindi' : 'English'}.\n${JSON.stringify({ brief })}` }],
      jsonSchema: { type: 'object', additionalProperties: false, required: ['title', 'body'], properties: { title: { type: 'string' }, body: { type: 'string' } } },
    });
    await this.record(tx, p, 'notice', { ...res.usage, model: res.model }, { question: brief, outcome: res.stopReason === 'refusal' ? 'refused' : 'ok' });
    try {
      const d = JSON.parse(res.text) as { title: string; body: string };
      return { title: d.title.trim().slice(0, 150), body: d.body.trim().slice(0, 4000) };
    } catch {
      throw new AppError('CONFLICT', { reason: 'ai_unavailable' });
    }
  }

  // ───────────── FR-AI-05 question papers ─────────────

  async draftPaper(p: Principal, input: z.infer<typeof zPaperDraft>) {
    const tx = this.db.tx;
    await this.checkLimit(tx, p);
    const branchId = requireBranch(p);
    const [cls, subject] = await Promise.all([tx.class.findFirst({ where: { id: input.classId, branchId } }), tx.subject.findFirst({ where: { id: input.subjectId, branchId } })]);
    if (!cls || !subject) throw notFound(cls ? 'subject' : 'class');
    if (p.permissions.get('ai.papers') === 'A' && !(await tx.teacherAssignment.findFirst({ where: { membershipId: p.membershipId, subjectId: subject.id, section: { classId: cls.id } } }))) throw notFound('subject');
    const res = await this.call({
      purpose: 'paper', system: PAPER_SYSTEM, maxTokens: 32000, effort: 'medium',
      messages: [{ role: 'user', content: `Draft a paper. ${JSON.stringify({ class: cls.name, subject: subject.name, chapters: input.chapters, blueprint: input.blueprint, difficulty: input.difficulty, language: input.language === 'hi' ? 'Hindi' : 'English', durationMinutes: input.durationMinutes })}` }],
      jsonSchema: {
        type: 'object', additionalProperties: false, required: ['title', 'sections'],
        properties: {
          title: { type: 'string' },
          sections: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['heading', 'instructions', 'questions'], properties: { heading: { type: 'string' }, instructions: { type: 'string' }, questions: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['text', 'marks', 'answer'], properties: { text: { type: 'string' }, marks: { type: 'number' }, answer: { type: 'string' } } } } } } },
        },
      },
    });
    await this.record(tx, p, 'paper', { ...res.usage, model: res.model }, { outcome: res.stopReason === 'refusal' ? 'refused' : 'ok' });
    let draft: { title: string; sections: Array<{ heading: string; instructions: string; questions: Array<{ text: string; marks: number; answer: string }> }> };
    try {
      draft = JSON.parse(res.text) as typeof draft;
    } catch {
      throw new AppError('CONFLICT', { reason: 'ai_unavailable' });
    }
    const paper = await tx.questionPaper.create({ data: { organizationId: p.organizationId, branchId, classId: cls.id, subjectId: subject.id, title: draft.title.slice(0, 150) || `${subject.name} ${cls.name}`, content: { sections: draft.sections }, aiDrafted: true, createdBy: p.membershipId } });
    return { id: paper.id, title: paper.title, content: { sections: draft.sections }, totalMarks: draft.sections.reduce((t, s) => t + s.questions.reduce((a, q) => a + q.marks, 0), 0) };
  }

  async papers(p: Principal) {
    const tx = this.db.tx;
    const rows = await tx.questionPaper.findMany({ where: { branchId: requireBranch(p), ...(p.permissions.get('ai.papers') === 'A' ? { createdBy: p.membershipId } : {}) }, orderBy: { updatedAt: 'desc' }, take: 100 });
    const [classes, subjects] = await Promise.all([tx.class.findMany({ where: { id: { in: rows.map((r) => r.classId) } }, select: { id: true, name: true } }), tx.subject.findMany({ where: { id: { in: rows.map((r) => r.subjectId) } }, select: { id: true, name: true } })]);
    return rows.map((r) => ({ id: r.id, title: r.title, status: r.status, aiDrafted: r.aiDrafted, className: classes.find((c) => c.id === r.classId)?.name ?? '', subject: subjects.find((s) => s.id === r.subjectId)?.name ?? '', updatedAt: r.updatedAt }));
  }

  private async paperFor(tx: Tx, p: Principal, id: string) {
    const paper = await tx.questionPaper.findFirst({ where: { id, branchId: requireBranch(p) } });
    if (!paper || (p.permissions.get('ai.papers') === 'A' && paper.createdBy !== p.membershipId)) throw notFound('paper');
    return paper;
  }

  async paper(p: Principal, id: string) {
    const r = await this.paperFor(this.db.tx, p, id);
    return { id: r.id, title: r.title, status: r.status, aiDrafted: r.aiDrafted, content: r.content };
  }

  /** The teacher's edits; a paper is used only after a teacher saves it (final when they say so). */
  async savePaper(p: Principal, id: string, input: z.infer<typeof zPaperSave>) {
    const tx = this.db.tx;
    await this.paperFor(tx, p, id);
    await tx.questionPaper.update({ where: { id }, data: { title: input.title, content: input.content, status: input.status } });
    if (input.status === 'final') await this.audit.record({ action: 'ai.paper.final', entityType: 'question_paper', entityId: id });
    return { id, status: input.status };
  }
}
