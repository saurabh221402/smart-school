import Anthropic from '@anthropic-ai/sdk';

/**
 * PRD 11.1 `AiProvider`: the one place smartSchool talks to a language model. Features (Ask,
 * remarks, question papers, the parent WhatsApp assistant) build requests in these terms; the
 * adapter maps them to the provider. `rawAssistant` is the provider's own assistant content and
 * must be sent back unchanged in the next request of a tool loop (it can carry thinking blocks).
 */
export type AiPurpose = 'ask' | 'remarks' | 'paper' | 'parent' | 'insights' | 'notice';
export interface AiTool { name: string; description: string; input_schema: Record<string, unknown> }
export interface AiToolResult { type: 'tool_result'; tool_use_id: string; content: string; is_error?: boolean }
export type AiMessage =
  | { role: 'user'; content: string | AiToolResult[] }
  | { role: 'assistant'; content: unknown[] };
export interface AiRequest {
  purpose: AiPurpose;
  /** Stable instructions (cached by the provider); put per-request data in messages. */
  system: string;
  messages: AiMessage[];
  tools?: AiTool[];
  /** Ask for JSON matching this schema (structured output). */
  jsonSchema?: Record<string, unknown>;
  maxTokens?: number;
  effort?: 'low' | 'medium' | 'high';
}
export interface AiToolCall { id: string; name: string; input: Record<string, unknown> }
export interface AiResponse {
  text: string;
  toolCalls: AiToolCall[];
  stopReason: 'end_turn' | 'tool_use' | 'max_tokens' | 'refusal' | 'other';
  rawAssistant: unknown[];
  usage: { inputTokens: number; outputTokens: number };
  model: string;
}
export interface AiProvider {
  readonly key: string;
  complete(req: AiRequest): Promise<AiResponse>;
}

/** AI switched off: features say so instead of failing. */
export class NoAi implements AiProvider {
  readonly key = 'off';
  async complete(): Promise<AiResponse> {
    throw new Error('ai_not_configured');
  }
}

/** Claude through the Messages API (manual tool loop is run by the caller). */
export class ClaudeAi implements AiProvider {
  readonly key = 'anthropic';
  private readonly client: Anthropic;
  constructor(apiKey: string, private readonly model: string) {
    this.client = new Anthropic({ apiKey, maxRetries: 2, timeout: 120_000 });
  }

  async complete(req: AiRequest): Promise<AiResponse> {
    const res = await this.client.beta.messages.create({
      model: this.model,
      max_tokens: req.maxTokens ?? 16000,
      // Tools render before system: caching the system block caches both for the whole tool loop.
      system: [{ type: 'text', text: req.system, cache_control: { type: 'ephemeral' } }],
      messages: req.messages as Anthropic.Beta.BetaMessageParam[],
      ...(req.tools?.length ? { tools: req.tools.map((t) => ({ ...t, input_schema: t.input_schema as Anthropic.Beta.BetaTool.InputSchema })) } : {}),
      output_config: { effort: req.effort ?? 'medium', ...(req.jsonSchema ? { format: { type: 'json_schema' as const, schema: req.jsonSchema } } : {}) },
      // A safety decline is retried on a fallback model chosen by the API.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
    });
    const text = res.content.filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === 'text').map((b) => b.text).join('\n').trim();
    const toolCalls = res.content
      .filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === 'tool_use')
      .map((b) => ({ id: b.id, name: b.name, input: (b.input ?? {}) as Record<string, unknown> }));
    const stop = res.stop_reason;
    return {
      text, toolCalls,
      stopReason: stop === 'end_turn' || stop === 'tool_use' || stop === 'max_tokens' || stop === 'refusal' ? stop : 'other',
      rawAssistant: res.content as unknown[],
      usage: { inputTokens: res.usage.input_tokens + (res.usage.cache_read_input_tokens ?? 0) + (res.usage.cache_creation_input_tokens ?? 0), outputTokens: res.usage.output_tokens },
      model: res.model,
    };
  }
}

const KEYWORDS: Array<[RegExp, string]> = [
  [/defaulter|overdue|not paid|बकाया छात्र/i, 'fee_defaulters'],
  [/collect|received|संग्रह/i, 'fee_collection'],
  [/fee|pending|outstanding|due|फ़ीस|शुल्क/i, 'fee_outstanding'],
  [/chronic|frequently absent|अक्सर अनुपस्थित/i, 'chronic_absentees'],
  [/attendance|absent|present|उपस्थिति/i, 'attendance_today'],
  [/enquir|admission|पूछताछ|प्रवेश/i, 'admissions_funnel'],
  [/how many|students|strength|छात्र/i, 'student_counts'],
  [/homework|गृहकार्य/i, 'child_homework'],
  [/fee|due|pay|फ़ीस/i, 'child_fees'],
  [/attendance|absent|present|उपस्थिति/i, 'child_attendance'],
];

/**
 * Deterministic stand-in for development and tests: picks a tool by keywords, then summarises the
 * tool result; JSON tasks return schema-shaped drafts built from the input.
 */
export class MockAi implements AiProvider {
  /** One line per tool result: the report title, its filters and how many rows it has. */
  static describe(content: string): string {
    try {
      const r = JSON.parse(content) as { title?: string; filters?: string; rows?: unknown[] };
      if (r.title) return `${r.title}${r.filters ? ` (${r.filters})` : ''}: ${r.rows?.length ?? 0} rows.`;
    } catch { /* not a report */ }
    return content.slice(0, 200);
  }

  readonly key = 'mock';
  readonly requests: AiRequest[] = [];

  async complete(req: AiRequest): Promise<AiResponse> {
    this.requests.push(req);
    const last = req.messages.at(-1);
    const usage = { inputTokens: 100, outputTokens: 50 };
    const done = (text: string): AiResponse => ({ text, toolCalls: [], stopReason: 'end_turn', rawAssistant: [{ type: 'text', text }], usage, model: 'mock' });
    if (req.jsonSchema) return done(JSON.stringify(this.json(req)));
    if (last?.role === 'user' && Array.isArray(last.content)) {
      const results = last.content.map((r) => MockAi.describe(r.content)).join(' ');
      return done(`Here is what the school records show: ${results}`);
    }
    const question = typeof last?.content === 'string' ? last.content : '';
    const tool = KEYWORDS.find(([re, name]) => re.test(question) && req.tools?.some((t) => t.name === name))?.[1];
    if (!tool) return done("I don't know. I can only answer from the school's reports.");
    const id = `toolu_mock_${this.requests.length}`;
    const call = { id, name: tool, input: {} };
    return { text: '', toolCalls: [call], stopReason: 'tool_use', rawAssistant: [{ type: 'tool_use', ...call }], usage, model: 'mock' };
  }

  private json(req: AiRequest): unknown {
    const input = typeof req.messages[0]?.content === 'string' ? req.messages[0].content : '';
    const data = (() => { try { return JSON.parse(input.slice(input.indexOf('{'))) as Record<string, unknown>; } catch { return {}; } })();
    if (req.purpose === 'notice') {
      const brief = String(data.brief ?? '').trim();
      return { title: brief.split(/[.!?\n]/)[0]!.slice(0, 80) || 'Notice', body: `Dear parents,\n\n${brief}\n\nRegards,\nSchool office` };
    }
    if (req.purpose === 'insights') {
      const series = (data.series as Array<{ key: string; attendance: number | null; collection: number | null; admissions: number }> | undefined) ?? [];
      const last = series.at(-1);
      const prev = series.at(-2);
      const insights = [];
      if (last?.attendance != null) insights.push({ headline: `Attendance was ${last.attendance}% in the latest period`, detail: prev?.attendance != null ? `Previous period: ${prev.attendance}%.` : 'No earlier period to compare.', tone: (prev?.attendance ?? 0) > last.attendance ? 'watch' : 'good', area: 'attendance' });
      if (last?.collection != null) insights.push({ headline: 'Fee collection in the latest period', detail: `Collected ₹${(last.collection / 100).toLocaleString('en-IN')}.`, tone: 'good', area: 'fees' });
      const enquiries = ((data.funnel as Array<{ count: number }> | undefined) ?? []).reduce((a, f) => a + f.count, 0);
      insights.push({ headline: `${enquiries} admission enquiries in the funnel`, detail: 'Follow up the open ones this week.', tone: enquiries ? 'good' : 'watch', area: 'admissions' });
      return { insights };
    }
    if (req.purpose === 'remarks') {
      const students = (data.students as Array<{ id: string; name: string; percent: number | null; attendance: number | null }>) ?? [];
      return { remarks: students.map((s) => ({ studentId: s.id, remark: `${s.name.split(' ')[0]} scored ${s.percent ?? '–'}% with ${s.attendance ?? '–'}% attendance. Keep up regular practice.` })) };
    }
    const blueprint = (data.blueprint as Array<{ type: string; count: number; marks: number }>) ?? [];
    return {
      title: `${String(data.subject ?? 'Subject')} test`,
      sections: blueprint.map((b, i) => ({ heading: `Section ${String.fromCharCode(65 + i)}`, instructions: `${b.count} ${b.type} questions, ${b.marks} marks each`, questions: Array.from({ length: b.count }, (_, k) => ({ text: `Question ${k + 1} on ${(data.chapters as string[] | undefined)?.[k % ((data.chapters as string[] | undefined)?.length || 1)] ?? 'the chapter'}`, marks: b.marks, answer: 'Model answer' })) })),
    };
  }
}
