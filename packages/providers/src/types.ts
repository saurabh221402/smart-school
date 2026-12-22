/**
 * Provider adapter interfaces (PRD 11.1, 11.2). Business code depends only on these.
 * Real adapters (Razorpay/Cashfree, Meta Cloud API/BSP, DLT SMS, SES, S3) are added later
 * and selected by environment variables, never by editing business code.
 */

export interface SendResult {
  providerRef: string;
  status: 'queued' | 'sent' | 'delivered' | 'failed';
  costCredits: number;
  error?: string;
}

export interface WhatsAppMessage {
  to: string; // E.164
  templateKey: string;
  language: 'en' | 'hi';
  params: Record<string, string>;
  category: 'utility' | 'marketing' | 'authentication';
}

export interface WhatsAppProvider {
  readonly key: string;
  sendTemplate(msg: WhatsAppMessage): Promise<SendResult>;
}

export interface SmsMessage {
  to: string;
  dltTemplateId?: string;
  text: string;
}

export interface SmsProvider {
  readonly key: string;
  send(msg: SmsMessage): Promise<SendResult>;
}

export interface EmailMessage {
  to: string;
  subject: string;
  html: string;
  text?: string;
  attachments?: Array<{ filename: string; content: Buffer; contentType: string }>;
}

export interface EmailProvider {
  readonly key: string;
  send(msg: EmailMessage): Promise<SendResult>;
}

export interface CreateOrderInput {
  amountPaise: number;
  currency: 'INR';
  receipt: string;
  notes: Record<string, string>;
  /** Route settlement to a branch's linked account (FR-FEE-14). */
  linkedAccountId?: string;
}

export interface GatewayOrder {
  orderId: string;
  amountPaise: number;
  checkoutUrl: string;
}

export type GatewayEvent =
  | { type: 'payment.captured'; orderId: string; paymentId: string; amountPaise: number; method: string; raw: unknown }
  | { type: 'payment.failed'; orderId: string; paymentId: string; reason: string; raw: unknown }
  | { type: 'refund.processed'; paymentId: string; refundId: string; amountPaise: number; raw: unknown };

export interface Settlement {
  settlementId: string;
  paymentId: string;
  amountPaise: number;
  feePaise: number;
  settledAt: Date;
}

export interface PaymentGateway {
  readonly key: string;
  createOrder(input: CreateOrderInput): Promise<GatewayOrder>;
  /** Verifies the signature and parses the event. Throws on a bad signature (PRD 10.3 #8). */
  verifyWebhook(rawBody: Buffer, headers: Record<string, string | string[] | undefined>): GatewayEvent;
  refund(paymentId: string, amountPaise: number): Promise<{ refundId: string }>;
  listSettlements(from: Date, to: Date): Promise<Settlement[]>;
}

export interface FileStore {
  readonly key: string;
  put(key: string, body: Buffer, contentType: string): Promise<void>;
  get(key: string): Promise<Buffer>;
  delete(key: string): Promise<void>;
  /** Signed URL valid for `expiresInSec` (FR-STU-05: 10 minutes). */
  signedUrl(key: string, expiresInSec: number): Promise<string>;
}

export interface Analytics {
  /** IDs only; never personal data in properties (FR-PLT-02). */
  track(event: string, distinctId: string, properties?: Record<string, string | number | boolean>): void;
}

export interface PushTarget {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

export interface PushPayload {
  title: string;
  body: string;
  url?: string;
  tag?: string;
}

/** Web push to the installed PWA (PRD 10.5). `gone` means the subscription should be deleted. */
export interface PushProvider {
  readonly key: string;
  /** VAPID public key the browser subscribes with; null when push is not configured. */
  readonly publicKey: string | null;
  send(target: PushTarget, payload: PushPayload): Promise<'sent' | 'gone' | 'failed'>;
}
