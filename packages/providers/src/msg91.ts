import type { SendResult, SmsMessage, SmsProvider } from './types';

type Fetch = typeof fetch;

/**
 * MSG91 transactional SMS over DLT (PRD 15). Every template must be registered on the DLT portal;
 * SMS_DLT_TEMPLATES maps our template keys to DLT template ids (JSON). Text must match the
 * registered template exactly, so keep messages in en.json/hi.json in sync with DLT.
 */
export class Msg91Sms implements SmsProvider {
  readonly key = 'msg91';

  constructor(
    private readonly cfg: { authKey: string; sender: string; templates: Record<string, string> },
    private readonly http: Fetch = fetch,
  ) {
    if (!cfg.authKey || !cfg.sender) throw new Error('MSG91 needs SMS_AUTH_KEY and SMS_SENDER_ID');
  }

  async send(msg: SmsMessage): Promise<SendResult> {
    const dlt = msg.dltTemplateId ?? (msg.templateKey ? this.cfg.templates[msg.templateKey] : undefined);
    if (!dlt) return { providerRef: '', status: 'failed', costCredits: 0, error: 'no_dlt_template' };
    const mobile = msg.to.replace(/^\+/, '');
    const q = new URLSearchParams({
      authkey: this.cfg.authKey,
      mobiles: mobile,
      message: msg.text,
      sender: this.cfg.sender,
      route: '4',
      country: '0',
      DLT_TE_ID: dlt,
      unicode: /[^\x00-\x7F]/.test(msg.text) ? '1' : '0',
    });
    const res = await this.http(`https://api.msg91.com/api/sendhttp.php?${q.toString()}`, { method: 'GET', signal: AbortSignal.timeout(15_000) });
    const text = (await res.text()).trim();
    if (!res.ok || !/^[a-z0-9]{16,}$/i.test(text)) throw new Error(`msg91 ${res.status}`);
    return { providerRef: text, status: 'sent', costCredits: Math.max(1, Math.ceil(msg.text.length / 160)) };
  }
}
