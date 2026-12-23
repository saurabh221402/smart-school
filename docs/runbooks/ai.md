# Enabling AI

1. Product owner approves the paid Claude API account (it is billed per token).
2. Set on the API and worker: `AI_PROVIDER=anthropic`, `ANTHROPIC_API_KEY=…`, optionally `AI_MODEL` (default `claude-opus-5-5`). Restart both.
   The API refuses to start in production with `anthropic` and no key, or with `mock` unless `ALLOW_MOCK=true`.
3. Turn on the `ai` add-on for the school's branch (platform console → school → add-ons).
4. Optional per branch settings: `ai.dailyLimit` (default 200), `ai.whatsappAssistant` (parent WhatsApp answers; needs the WhatsApp webhook live).
5. Check: Ask → "How much fee is pending, class-wise?" returns a table; `ai_usage` gets a row with `outcome = ok`.

Turning off: set `AI_PROVIDER=off` (all AI screens show "not configured") or remove the add-on for a branch.
Usage per school: `select branch_id, purpose, count(*), sum(input_tokens), sum(output_tokens) from ai_usage where created_at > now() - interval '30 days' group by 1, 2;`
