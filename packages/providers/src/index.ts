import { LocalFileStore, MockEmail, MockOutbox, MockPaymentGateway, MockSms, MockWhatsApp, NoopAnalytics } from './mock';
import { MockPush, WebPushProvider } from './push';
import type { Analytics, EmailProvider, FileStore, PaymentGateway, PushProvider, SmsProvider, WhatsAppProvider } from './types';

export * from './types';
export * from './mock';
export * from './push';

export interface Providers {
  whatsapp: WhatsAppProvider;
  sms: SmsProvider;
  email: EmailProvider;
  payments: PaymentGateway;
  files: FileStore;
  analytics: Analytics;
  push: PushProvider;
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
  PAYMENT_WEBHOOK_SECRET?: string;
  FILE_URL_SECRET?: string;
  PUBLIC_API_URL?: string;
  WEB_ORIGIN?: string;
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  VAPID_SUBJECT?: string;
}

function unsupported(kind: string, key: string): never {
  throw new Error(`${kind} provider "${key}" is not available. Configure a supported adapter.`);
}

/** Builds adapters from configuration (PRD 11.1: swapped by configuration, never by code). */
export function createProviders(env: ProviderEnv, log: (m: string) => void = () => {}): Providers {
  const outbox = new MockOutbox();
  const whatsapp = (env.WHATSAPP_PROVIDER ?? 'mock') === 'mock' ? new MockWhatsApp(outbox, log) : unsupported('WhatsApp', env.WHATSAPP_PROVIDER!);
  const sms = (env.SMS_PROVIDER ?? 'mock') === 'mock' ? new MockSms(outbox, log) : unsupported('SMS', env.SMS_PROVIDER!);
  const email = (env.EMAIL_PROVIDER ?? 'mock') === 'mock' ? new MockEmail(outbox) : unsupported('Email', env.EMAIL_PROVIDER!);
  const payments =
    (env.PAYMENT_PROVIDER ?? 'mock') === 'mock'
      ? new MockPaymentGateway(env.PAYMENT_WEBHOOK_SECRET ?? 'mock-webhook-secret', env.WEB_ORIGIN ?? 'http://localhost:3000')
      : unsupported('Payment', env.PAYMENT_PROVIDER!);
  const files =
    (env.STORAGE_PROVIDER ?? 'local') === 'local'
      ? new LocalFileStore(env.STORAGE_LOCAL_DIR ?? '.data/files', env.FILE_URL_SECRET ?? 'dev-file-secret', env.PUBLIC_API_URL ?? 'http://localhost:4000/api/v1')
      : unsupported('Storage', env.STORAGE_PROVIDER!);
  const analytics = new NoopAnalytics();
  const push =
    env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY
      ? new WebPushProvider(env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_KEY, env.VAPID_SUBJECT ?? 'mailto:support@smartschool.in')
      : new MockPush(outbox);
  return { whatsapp, sms, email, payments, files, analytics, push, mockOutbox: outbox };
}
