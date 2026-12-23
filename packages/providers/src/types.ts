/**
 * Provider adapter interfaces (PRD 11.1, 11.2). Business code depends only on these.
 * Adapters (mock, Razorpay, Meta Cloud API, MSG91 DLT SMS, SMTP, S3) are selected by
 * environment variables, never by editing business code.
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
  language: string;
  params: Record<string, string>;
  category: 'utility' | 'marketing' | 'authentication';
}

/** A provider's delivery receipt (status webhook), matched to messages.provider_ref. */
export type DeliveryUpdate =
  | { providerRef: string; status: 'delivered' | 'failed'; error?: string }
  /** An inbound text (FR-WEB-03: "STOP" opts the number out of marketing). `from` is digits with country code. */
  | { status: 'inbound'; from: string; text: string };

export interface WhatsAppProvider {
  readonly key: string;
  sendTemplate(msg: WhatsAppMessage): Promise<SendResult>;
  /** Free-form reply inside the 24-hour customer-service window (FR-AI-04 assistant answers). */
  sendText?(to: string, text: string): Promise<SendResult>;
  /** Token Meta echoes in the GET handshake; absent for providers without webhooks. */
  readonly verifyToken?: string;
  /** Verifies the signature and returns delivery updates. Throws on a bad signature. */
  parseWebhook?(rawBody: Buffer, headers: Record<string, string | string[] | undefined>): DeliveryUpdate[];
}

export interface SmsMessage {
  to: string;
  dltTemplateId?: string;
  /** Our template key; adapters map it to the registered DLT template. */
  templateKey?: string;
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
  /** Where the payer completes an existing order (re-opened checkout). */
  checkoutUrl(orderId: string, amountPaise: number): string;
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

export interface BookInfo { title: string; authors: string[]; publisher: string | null; year: number | null; pages: number | null }

/** FR-LIB-01 catalogue lookup by ISBN. Only the ISBN leaves the system. */
export interface BookLookup {
  readonly key: string;
  lookup(isbn: string): Promise<BookInfo | null>;
}
