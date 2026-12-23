import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { maskMobile } from '@smartschool/contracts';
import type {
  Analytics,
  CreateOrderInput,
  EmailMessage,
  EmailProvider,
  FileStore,
  GatewayEvent,
  GatewayOrder,
  PaymentGateway,
  SendResult,
  Settlement,
  SmsMessage,
  SmsProvider,
  WhatsAppMessage,
  WhatsAppProvider,
} from './types';

export interface SentRecord {
  channel: 'whatsapp' | 'sms' | 'email';
  to: string;
  key: string;
  body: unknown;
  at: Date;
}

/** In-memory sink so tests and the dev console can see what was "sent". */
export class MockOutbox {
  readonly sent: SentRecord[] = [];
  record(r: Omit<SentRecord, 'at'>): void {
    this.sent.push({ ...r, at: new Date() });
    if (this.sent.length > 1000) this.sent.shift();
  }
  clear(): void {
    this.sent.length = 0;
  }
}

const ok = (costCredits: number, status: SendResult['status'] = 'sent'): SendResult => ({ providerRef: `mock_${randomUUID()}`, status, costCredits });

/** Numbers ending in 0000 simulate a WhatsApp number that never receives (drives SMS fallback tests). */
export const UNDELIVERABLE_SUFFIX = '0000';

export class MockWhatsApp implements WhatsAppProvider {
  readonly key = 'mock';
  constructor(private readonly outbox: MockOutbox, private readonly log: (m: string) => void = () => {}) {}
  async sendTemplate(msg: WhatsAppMessage): Promise<SendResult> {
    this.outbox.record({ channel: 'whatsapp', to: msg.to, key: msg.templateKey, body: msg.params });
    this.log(`[mock-whatsapp] ${msg.templateKey} (${msg.language}) → ${maskMobile(msg.to)}`);
    return ok(msg.category === 'marketing' ? 8 : 1, msg.to.endsWith(UNDELIVERABLE_SUFFIX) ? 'sent' : 'delivered');
  }
  async sendText(to: string, text: string): Promise<SendResult> {
    this.outbox.record({ channel: 'whatsapp', to, key: 'session_text', body: { text } });
    this.log(`[mock-whatsapp] text → ${maskMobile(to)}`);
    return ok(0, 'delivered');
  }
}

export class MockSms implements SmsProvider {
  readonly key = 'mock';
  constructor(private readonly outbox: MockOutbox, private readonly log: (m: string) => void = () => {}) {}
  async send(msg: SmsMessage): Promise<SendResult> {
    this.outbox.record({ channel: 'sms', to: msg.to, key: msg.dltTemplateId ?? 'sms', body: msg.text });
    this.log(`[mock-sms] → ${maskMobile(msg.to)}`);
    return ok(Math.max(1, Math.ceil(msg.text.length / 160)), 'delivered');
  }
}

export class MockEmail implements EmailProvider {
  readonly key = 'mock';
  constructor(private readonly outbox: MockOutbox) {}
  async send(msg: EmailMessage): Promise<SendResult> {
    this.outbox.record({ channel: 'email', to: msg.to, key: msg.subject, body: msg.text ?? msg.html });
    return ok(0, 'delivered');
  }
}

/**
 * Mock gateway: orders "pay" through a local checkout page that calls our webhook with an
 * HMAC signature, exercising the same verify-then-mark-paid path as a real gateway.
 */
export class MockPaymentGateway implements PaymentGateway {
  readonly key = 'mock';
  private readonly payments = new Map<string, { amountPaise: number; at: Date }>();
  /** Orders created, for tests and the dev console (FR-FEE-14 routing is visible here). */
  readonly orders = new Map<string, CreateOrderInput>();
  constructor(private readonly secret: string, private readonly checkoutBaseUrl: string) {}

  checkoutUrl(orderId: string, amountPaise: number): string {
    return `${this.checkoutBaseUrl}/pay/mock-checkout?order=${orderId}&amount=${amountPaise}`;
  }

  async createOrder(input: CreateOrderInput): Promise<GatewayOrder> {
    const orderId = `order_mock_${randomUUID()}`;
    this.orders.set(orderId, input);
    return { orderId, amountPaise: input.amountPaise, checkoutUrl: this.checkoutUrl(orderId, input.amountPaise) };
  }

  sign(body: string): string {
    return createHmac('sha256', this.secret).update(body).digest('hex');
  }

  verifyWebhook(rawBody: Buffer, headers: Record<string, string | string[] | undefined>): GatewayEvent {
    const given = headers['x-mock-signature'];
    if (typeof given !== 'string') throw new Error('missing signature');
    const expected = this.sign(rawBody.toString('utf8'));
    const a = Buffer.from(given, 'hex');
    const b = Buffer.from(expected, 'hex');
    if (a.length !== b.length || !timingSafeEqual(a, b)) throw new Error('bad signature');
    const event = JSON.parse(rawBody.toString('utf8')) as GatewayEvent;
    if (event.type === 'payment.captured') this.payments.set(event.paymentId, { amountPaise: event.amountPaise, at: new Date() });
    return { ...event, raw: event };
  }

  async refund(paymentId: string, _amountPaise: number): Promise<{ refundId: string }> {
    return { refundId: `rfnd_mock_${paymentId}` };
  }

  async listSettlements(from: Date, to: Date): Promise<Settlement[]> {
    return [...this.payments.entries()]
      .filter(([, p]) => p.at >= from && p.at <= to)
      .map(([paymentId, p]) => ({
        settlementId: `setl_mock_${paymentId}`,
        paymentId,
        amountPaise: p.amountPaise,
        feePaise: Math.round(p.amountPaise * 0.0018),
        settledAt: p.at,
      }));
  }
}

/** Local-disk file store with HMAC-signed, expiring URLs (dev and stage 0). */
export class LocalFileStore implements FileStore {
  readonly key = 'local';
  constructor(private readonly dir: string, private readonly secret: string, private readonly publicBaseUrl: string) {}

  private resolve(key: string): string {
    const p = path.resolve(this.dir, key);
    if (!p.startsWith(path.resolve(this.dir) + path.sep)) throw new Error('invalid file key');
    return p;
  }
  async put(key: string, body: Buffer, _contentType?: string): Promise<void> {
    const p = this.resolve(key);
    await mkdir(path.dirname(p), { recursive: true });
    await writeFile(p, body);
  }
  get(key: string): Promise<Buffer> {
    return readFile(this.resolve(key));
  }
  async delete(key: string): Promise<void> {
    await rm(this.resolve(key), { force: true });
  }
  async signedUrl(key: string, expiresInSec: number): Promise<string> {
    const exp = Math.floor(Date.now() / 1000) + expiresInSec;
    const sig = createHmac('sha256', this.secret).update(`${key}:${exp}`).digest('base64url');
    return `${this.publicBaseUrl}/files/${encodeURIComponent(key)}?exp=${exp}&sig=${sig}`;
  }
  verify(key: string, exp: number, sig: string): boolean {
    if (exp < Date.now() / 1000) return false;
    const expected = createHmac('sha256', this.secret).update(`${key}:${exp}`).digest('base64url');
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    return a.length === b.length && timingSafeEqual(a, b);
  }
}

export class NoopAnalytics implements Analytics {
  track(): void {}
}
