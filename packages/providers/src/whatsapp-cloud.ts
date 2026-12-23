import { createHmac, timingSafeEqual } from 'node:crypto';
import type { DeliveryUpdate, SendResult, WhatsAppMessage, WhatsAppProvider } from './types';

type Fetch = typeof fetch;

interface StatusEntry {
  id: string;
  status: 'sent' | 'delivered' | 'read' | 'failed';
  errors?: Array<{ code: number; title?: string }>;
}

/**
 * Meta WhatsApp Cloud API (PRD 15). Templates must be approved in WhatsApp Manager under the name
 * `${prefix}${templateKey}` with NAMED parameters matching the message placeholders
 * (docs/runbooks/whatsapp-templates.md). Delivery comes back through the status webhook.
 */
export class WhatsAppCloudProvider implements WhatsAppProvider {
  readonly key = 'meta';

  constructor(
    private readonly cfg: { phoneNumberId: string; accessToken: string; appSecret: string; verifyToken: string; templatePrefix?: string; graphVersion?: string },
    private readonly http: Fetch = fetch,
  ) {
    if (!cfg.phoneNumberId || !cfg.accessToken || !cfg.appSecret || !cfg.verifyToken) {
      throw new Error('WhatsApp Cloud needs WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_ACCESS_TOKEN, WHATSAPP_APP_SECRET and WHATSAPP_VERIFY_TOKEN');
    }
  }

  get verifyToken(): string {
    return this.cfg.verifyToken;
  }

  private body(msg: WhatsAppMessage) {
    const to = msg.to.replace(/^\+/, '');
    const name = `${this.cfg.templatePrefix ?? 'ss_'}${msg.templateKey}`;
    const language = { code: msg.language };
    // Authentication templates take the code positionally plus the copy-code button.
    if (msg.category === 'authentication') {
      const code = msg.params.code ?? '';
      return {
        messaging_product: 'whatsapp', to, type: 'template',
        template: { name, language, components: [
          { type: 'body', parameters: [{ type: 'text', text: code }] },
          { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: code }] },
        ] },
      };
    }
    const parameters = Object.entries(msg.params).map(([k, v]) => ({ type: 'text', parameter_name: k, text: (v || '-').slice(0, 1000) }));
    return {
      messaging_product: 'whatsapp', to, type: 'template',
      template: { name, language, ...(parameters.length ? { components: [{ type: 'body', parameters }] } : {}) },
    };
  }

  async sendTemplate(msg: WhatsAppMessage): Promise<SendResult> {
    return this.post(this.body(msg));
  }

  /** Free-form text, allowed only within 24 hours of the person's last message to us. */
  async sendText(to: string, text: string): Promise<SendResult> {
    return this.post({ messaging_product: 'whatsapp', to: to.replace(/^\+/, ''), type: 'text', text: { body: text.slice(0, 4000), preview_url: true } });
  }

  private async post(body: unknown): Promise<SendResult> {
    const res = await this.http(`https://graph.facebook.com/${this.cfg.graphVersion ?? 'v23.0'}/${this.cfg.phoneNumberId}/messages`, {
      method: 'POST',
      headers: { authorization: `Bearer ${this.cfg.accessToken}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
    const json = (await res.json().catch(() => ({}))) as { messages?: Array<{ id: string }>; error?: { code?: number; message?: string } };
    if (!res.ok || !json.messages?.[0]) {
      const code = json.error?.code;
      // Permanent errors (bad number, template issues) fail now so the SMS fallback runs; others retry.
      if (res.status >= 400 && res.status < 500 && res.status !== 429) {
        return { providerRef: '', status: 'failed', costCredits: 0, error: `meta ${code ?? res.status}` };
      }
      throw new Error(`meta ${res.status} ${code ?? ''}`.trim());
    }
    return { providerRef: json.messages[0].id, status: 'sent', costCredits: 1 };
  }

  /** Verifies `X-Hub-Signature-256` over the raw body and returns delivery updates. */
  parseWebhook(rawBody: Buffer, headers: Record<string, string | string[] | undefined>): DeliveryUpdate[] {
    const given = headers['x-hub-signature-256'];
    if (typeof given !== 'string' || !given.startsWith('sha256=')) throw new Error('missing signature');
    const expected = `sha256=${createHmac('sha256', this.cfg.appSecret).update(rawBody).digest('hex')}`;
    const a = Buffer.from(given);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) throw new Error('bad signature');
    const body = JSON.parse(rawBody.toString('utf8')) as { entry?: Array<{ changes?: Array<{ value?: { statuses?: StatusEntry[]; messages?: Array<{ from?: string; type?: string; text?: { body?: string }; button?: { text?: string } }> } }> }> };
    const out: DeliveryUpdate[] = [];
    for (const e of body.entry ?? []) {
      for (const c of e.changes ?? []) {
        for (const s of c.value?.statuses ?? []) {
          if (s.status === 'delivered' || s.status === 'read') out.push({ providerRef: s.id, status: 'delivered' });
          else if (s.status === 'failed') out.push({ providerRef: s.id, status: 'failed', error: `meta ${s.errors?.[0]?.code ?? ''}`.trim() });
        }
        for (const m of c.value?.messages ?? []) {
          const text = m.text?.body ?? m.button?.text;
          if (m.from && text) out.push({ status: 'inbound', from: m.from.replace(/\D/g, ''), text: text.slice(0, 200) });
        }
      }
    }
    return out;
  }
}
