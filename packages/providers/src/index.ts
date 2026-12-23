import { ClaudeAi, MockAi, NoAi, type AiProvider } from './ai';
import { MockBookLookup, NoBookLookup, OpenLibraryLookup } from './books';
import { ClamdScanner, MockScanner, NoScanner, type VirusScanner } from './scanner';
import { LocalFileStore, MockEmail, MockOutbox, MockPaymentGateway, MockSms, MockWhatsApp, NoopAnalytics } from './mock';
import { Msg91Sms } from './msg91';
import { MockPush, WebPushProvider } from './push';
import { RazorpayGateway } from './razorpay';
import { S3FileStore } from './s3';
import { SmtpEmail } from './smtp';
import type { Analytics, BookLookup, EmailProvider, FileStore, PaymentGateway, PushProvider, SmsProvider, WhatsAppProvider } from './types';
import { WhatsAppCloudProvider } from './whatsapp-cloud';

export * from './types';
export * from './mock';
export * from './push';
export * from './razorpay';
export * from './whatsapp-cloud';
export * from './msg91';
export * from './smtp';
export * from './s3';
export * from './books';
export * from './scanner';
export * from './errors';
export * from './ai';

export interface Providers {
  whatsapp: WhatsAppProvider;
  sms: SmsProvider;
  email: EmailProvider;
  payments: PaymentGateway;
  files: FileStore;
  analytics: Analytics;
  push: PushProvider;
  books: BookLookup;
  scanner: VirusScanner;
  ai: AiProvider;
  /** Present when any mock messaging adapter is active (dev/test). */
  mockOutbox?: MockOutbox;
}

export interface ProviderEnv {
  WHATSAPP_PROVIDER?: string;
  SMS_PROVIDER?: string;
  EMAIL_PROVIDER?: string;
  PAYMENT_PROVIDER?: string;
  STORAGE_PROVIDER?: string;
  STORAGE_LOCAL_DIR?: string;
  ANALYTICS_PROVIDER?: string;
  BOOK_LOOKUP_PROVIDER?: string;
  VIRUS_SCANNER?: string;
  CLAMAV_HOST?: string;
  CLAMAV_PORT?: string;
  AI_PROVIDER?: string;
  ANTHROPIC_API_KEY?: string;
  AI_MODEL?: string;
  PAYMENT_WEBHOOK_SECRET?: string;
  FILE_URL_SECRET?: string;
  PUBLIC_API_URL?: string;
  WEB_ORIGIN?: string;
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  VAPID_SUBJECT?: string;
  RAZORPAY_KEY_ID?: string;
  RAZORPAY_KEY_SECRET?: string;
  WHATSAPP_PHONE_NUMBER_ID?: string;
  WHATSAPP_ACCESS_TOKEN?: string;
  WHATSAPP_APP_SECRET?: string;
  WHATSAPP_VERIFY_TOKEN?: string;
  WHATSAPP_TEMPLATE_PREFIX?: string;
  SMS_AUTH_KEY?: string;
  SMS_SENDER_ID?: string;
  /** JSON object: template key -> DLT template id. */
  SMS_DLT_TEMPLATES?: string;
  SMTP_URL?: string;
  EMAIL_FROM?: string;
  S3_BUCKET?: string;
  S3_REGION?: string;
  S3_ENDPOINT?: string;
  S3_ACCESS_KEY_ID?: string;
  S3_SECRET_ACCESS_KEY?: string;
  S3_FORCE_PATH_STYLE?: string;
}

function unsupported(kind: string, key: string): never {
  throw new Error(`${kind} provider "${key}" is not available. Configure a supported adapter.`);
}

/** Builds adapters from configuration (PRD 11.1: swapped by configuration, never by code). */
export function createProviders(env: ProviderEnv, log: (m: string) => void = () => {}): Providers {
  const outbox = new MockOutbox();
  const webOrigin = env.WEB_ORIGIN ?? 'http://localhost:3000';

  const wa = env.WHATSAPP_PROVIDER ?? 'mock';
  const whatsapp: WhatsAppProvider =
    wa === 'mock' ? new MockWhatsApp(outbox, log)
    : wa === 'meta' ? new WhatsAppCloudProvider({ phoneNumberId: env.WHATSAPP_PHONE_NUMBER_ID ?? '', accessToken: env.WHATSAPP_ACCESS_TOKEN ?? '', appSecret: env.WHATSAPP_APP_SECRET ?? '', verifyToken: env.WHATSAPP_VERIFY_TOKEN ?? '', templatePrefix: env.WHATSAPP_TEMPLATE_PREFIX })
    : unsupported('WhatsApp', wa);

  const smsKey = env.SMS_PROVIDER ?? 'mock';
  const sms: SmsProvider =
    smsKey === 'mock' ? new MockSms(outbox, log)
    : smsKey === 'msg91' ? new Msg91Sms({ authKey: env.SMS_AUTH_KEY ?? '', sender: env.SMS_SENDER_ID ?? '', templates: parseJson(env.SMS_DLT_TEMPLATES) })
    : unsupported('SMS', smsKey);

  const emailKey = env.EMAIL_PROVIDER ?? 'mock';
  const email: EmailProvider =
    emailKey === 'mock' ? new MockEmail(outbox)
    : emailKey === 'smtp' ? new SmtpEmail({ url: env.SMTP_URL ?? '', from: env.EMAIL_FROM ?? '' })
    : unsupported('Email', emailKey);

  const payKey = env.PAYMENT_PROVIDER ?? 'mock';
  const payments: PaymentGateway =
    payKey === 'mock' ? new MockPaymentGateway(env.PAYMENT_WEBHOOK_SECRET ?? 'mock-webhook-secret', webOrigin)
    : payKey === 'razorpay' ? new RazorpayGateway(env.RAZORPAY_KEY_ID ?? '', env.RAZORPAY_KEY_SECRET ?? '', env.PAYMENT_WEBHOOK_SECRET ?? '', webOrigin)
    : unsupported('Payment', payKey);

  const storeKey = env.STORAGE_PROVIDER ?? 'local';
  const files: FileStore =
    storeKey === 'local' ? new LocalFileStore(env.STORAGE_LOCAL_DIR ?? '.data/files', env.FILE_URL_SECRET ?? 'dev-file-secret', env.PUBLIC_API_URL ?? 'http://localhost:4000/api/v1')
    : storeKey === 's3' ? new S3FileStore({ bucket: env.S3_BUCKET ?? '', region: env.S3_REGION ?? 'ap-south-1', endpoint: env.S3_ENDPOINT, accessKeyId: env.S3_ACCESS_KEY_ID, secretAccessKey: env.S3_SECRET_ACCESS_KEY, forcePathStyle: env.S3_FORCE_PATH_STYLE === 'true' })
    : unsupported('Storage', storeKey);

  const analytics = new NoopAnalytics();
  const push =
    env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY
      ? new WebPushProvider(env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_KEY, env.VAPID_SUBJECT ?? 'mailto:support@smartschool.in')
      : new MockPush(outbox);
  const bookKey = env.BOOK_LOOKUP_PROVIDER ?? 'mock';
  const books: BookLookup = bookKey === 'mock' ? new MockBookLookup() : bookKey === 'openlibrary' ? new OpenLibraryLookup() : bookKey === 'off' ? new NoBookLookup() : unsupported('Book lookup', bookKey);
  const aiKey = env.AI_PROVIDER ?? 'mock';
  const ai: AiProvider = aiKey === 'mock' ? new MockAi() : aiKey === 'off' ? new NoAi() : aiKey === 'anthropic' ? new ClaudeAi(env.ANTHROPIC_API_KEY ?? '', env.AI_MODEL || 'claude-opus-5-5') : unsupported('AI', aiKey);
  const scanKey = env.VIRUS_SCANNER ?? 'mock';
  const scanner: VirusScanner = scanKey === 'mock' ? new MockScanner() : scanKey === 'off' ? new NoScanner() : scanKey === 'clamd' ? new ClamdScanner(env.CLAMAV_HOST ?? 'clamav', Number(env.CLAMAV_PORT ?? 3310)) : unsupported('Virus scanner', scanKey);
  return { whatsapp, sms, email, payments, files, analytics, push, books, ai, scanner, mockOutbox: outbox };
}

function parseJson(v: string | undefined): Record<string, string> {
  if (!v) return {};
  try {
    return JSON.parse(v) as Record<string, string>;
  } catch {
    throw new Error('SMS_DLT_TEMPLATES must be a JSON object');
  }
}
