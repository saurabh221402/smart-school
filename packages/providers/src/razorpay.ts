import { createHmac, timingSafeEqual } from 'node:crypto';
import type { CreateOrderInput, GatewayEvent, GatewayOrder, PaymentGateway, Settlement } from './types';

type Fetch = typeof fetch;

interface RzpPayment {
  id: string;
  order_id: string;
  amount: number;
  method: string;
  error_description?: string | null;
}

interface RzpEvent {
  event: string;
  payload: {
    payment?: { entity: RzpPayment };
    refund?: { entity: { id: string; payment_id: string; amount: number } };
  };
}

interface ReconItem {
  type: string;
  entity_id: string;
  payment_id: string | null;
  amount: number;
  fee: number;
  settled: boolean;
  settled_at: number | null;
  settlement_id: string | null;
}

/**
 * Razorpay adapter (PRD 15). Orders + Standard Checkout; payments are confirmed only by the
 * `x-razorpay-signature` HMAC-SHA256 webhook over the raw body. Branch settlement through Route
 * transfers when a linked account is configured (FR-FEE-14).
 */
export class RazorpayGateway implements PaymentGateway {
  readonly key = 'razorpay';
  private readonly base = 'https://api.razorpay.com/v1';

  constructor(
    private readonly keyId: string,
    private readonly keySecret: string,
    private readonly webhookSecret: string,
    private readonly webOrigin: string,
    private readonly http: Fetch = fetch,
  ) {
    if (!keyId || !keySecret || !webhookSecret) throw new Error('Razorpay needs RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET and PAYMENT_WEBHOOK_SECRET');
  }

  private async call<T>(method: 'GET' | 'POST', path: string, body?: object): Promise<T> {
    const res = await this.http(`${this.base}${path}`, {
      method,
      headers: {
        authorization: `Basic ${Buffer.from(`${this.keyId}:${this.keySecret}`).toString('base64')}`,
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15_000),
    });
    const json = (await res.json().catch(() => ({}))) as T & { error?: { code?: string; description?: string } };
    if (!res.ok) throw new Error(`razorpay ${res.status}: ${json.error?.code ?? 'error'} ${json.error?.description ?? ''}`.trim());
    return json;
  }

  checkoutUrl(orderId: string, amountPaise: number): string {
    const q = new URLSearchParams({ order: orderId, amount: String(amountPaise), key: this.keyId });
    return `${this.webOrigin}/pay/razorpay?${q.toString()}`;
  }

  async createOrder(input: CreateOrderInput): Promise<GatewayOrder> {
    const order = await this.call<{ id: string; amount: number }>('POST', '/orders', {
      amount: input.amountPaise,
      currency: input.currency,
      receipt: input.receipt.slice(0, 40),
      notes: input.notes,
      ...(input.linkedAccountId ? { transfers: [{ account: input.linkedAccountId, amount: input.amountPaise, currency: input.currency }] } : {}),
    });
    return { orderId: order.id, amountPaise: order.amount, checkoutUrl: this.checkoutUrl(order.id, order.amount) };
  }

  verifyWebhook(rawBody: Buffer, headers: Record<string, string | string[] | undefined>): GatewayEvent {
    const given = headers['x-razorpay-signature'];
    if (typeof given !== 'string') throw new Error('missing signature');
    const expected = createHmac('sha256', this.webhookSecret).update(rawBody).digest('hex');
    const a = Buffer.from(given, 'utf8');
    const b = Buffer.from(expected, 'utf8');
    if (a.length !== b.length || !timingSafeEqual(a, b)) throw new Error('bad signature');
    const e = JSON.parse(rawBody.toString('utf8')) as RzpEvent;
    const p = e.payload.payment?.entity;
    if ((e.event === 'payment.captured' || e.event === 'order.paid') && p) {
      return { type: 'payment.captured', orderId: p.order_id, paymentId: p.id, amountPaise: p.amount, method: p.method, raw: e };
    }
    if (e.event === 'payment.failed' && p) {
      return { type: 'payment.failed', orderId: p.order_id, paymentId: p.id, reason: (p.error_description ?? 'failed').slice(0, 200), raw: e };
    }
    const r = e.payload.refund?.entity;
    if (e.event === 'refund.processed' && r) {
      return { type: 'refund.processed', paymentId: r.payment_id, refundId: r.id, amountPaise: r.amount, raw: e };
    }
    throw new Error(`unhandled event ${e.event}`);
  }

  async refund(paymentId: string, amountPaise: number): Promise<{ refundId: string }> {
    const r = await this.call<{ id: string }>('POST', `/payments/${encodeURIComponent(paymentId)}/refund`, { amount: amountPaise, reverse_all: true });
    return { refundId: r.id };
  }

  /** Settlement recon, one day at a time (the API is per day), paged. */
  async listSettlements(from: Date, to: Date): Promise<Settlement[]> {
    const out: Settlement[] = [];
    for (let d = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate())); d <= to; d = new Date(d.getTime() + 86_400_000)) {
      for (let skip = 0; ; skip += 1000) {
        const q = new URLSearchParams({ year: String(d.getUTCFullYear()), month: String(d.getUTCMonth() + 1), day: String(d.getUTCDate()), count: '1000', skip: String(skip) });
        const page = await this.call<{ items: ReconItem[] }>('GET', `/settlements/recon/combined?${q.toString()}`);
        for (const i of page.items) {
          if (i.type !== 'payment' || !i.settled || !i.settled_at) continue;
          out.push({ settlementId: i.settlement_id ?? '', paymentId: i.entity_id, amountPaise: i.amount, feePaise: i.fee, settledAt: new Date(i.settled_at * 1000) });
        }
        if (page.items.length < 1000) break;
      }
    }
    return out;
  }
}
