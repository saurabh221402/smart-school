import path from 'node:path';
import { config } from 'dotenv';
import { z } from 'zod';

config({ path: path.resolve(__dirname, '../../../../.env'), quiet: true });

const zEnv = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_PORT: z.coerce.number().int().default(4000),
  DATABASE_APP_URL: z.string().url(),
  WEB_ORIGIN: z.string().url().default('http://localhost:3000'),
  JWT_ACCESS_SECRET: z.string().min(32),
  OTP_PEPPER: z.string().min(16),
  FIELD_ENCRYPTION_KEY: z.string().min(32),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  PAYMENT_PROVIDER: z.string().default('mock'),
  WHATSAPP_PROVIDER: z.string().default('mock'),
  SMS_PROVIDER: z.string().default('mock'),
  EMAIL_PROVIDER: z.string().default('mock'),
  STORAGE_PROVIDER: z.string().default('local'),
  // Relative paths resolve from the repository root so the API and worker share one directory.
  STORAGE_LOCAL_DIR: z.string().default('.data/files').transform((d) => path.resolve(__dirname, '../../../..', d)),
  ANALYTICS_PROVIDER: z.string().default('noop'),
  BOOK_LOOKUP_PROVIDER: z.enum(['mock', 'openlibrary', 'off']).default('mock'),
  /** Upload virus scanning (PRD 10.3 #7): clamd sidecar in production; mock (EICAR only) in development. */
  VIRUS_SCANNER: z.enum(['mock', 'clamd', 'off']).default('mock'),
  CLAMAV_HOST: z.string().default('clamav'),
  CLAMAV_PORT: z.string().default('3310'),
  ALLOW_UNSCANNED_UPLOADS: z.enum(['true', 'false']).default('false'),
  /** Error tracking (PRD 10.6): a Sentry or GlitchTip DSN; empty = off. */
  SENTRY_DSN: z.string().optional(),
  SENTRY_ENVIRONMENT: z.string().optional(),
  RELEASE: z.string().optional(),
  /** M9 AI (PRD 11.1 AiProvider): mock in development, anthropic with a key, or off. */
  AI_PROVIDER: z.enum(['mock', 'anthropic', 'off']).default('mock'),
  ANTHROPIC_API_KEY: z.string().optional(),
  AI_MODEL: z.string().default('claude-opus-5-5'),
  PAYMENT_WEBHOOK_SECRET: z.string().default('mock-webhook-secret'),
  FILE_URL_SECRET: z.string().default('dev-file-secret'),
  VAPID_PUBLIC_KEY: z.string().optional(),
  VAPID_PRIVATE_KEY: z.string().optional(),
  VAPID_SUBJECT: z.string().optional(),
  PUBLIC_API_URL: z.string().url().optional(),
  /** Base domain for school sites ({slug}.ROOT_DOMAIN) and the app (app.ROOT_DOMAIN). */
  ROOT_DOMAIN: z.string().optional(),
  RAZORPAY_KEY_ID: z.string().optional(),
  RAZORPAY_KEY_SECRET: z.string().optional(),
  WHATSAPP_PHONE_NUMBER_ID: z.string().optional(),
  WHATSAPP_ACCESS_TOKEN: z.string().optional(),
  WHATSAPP_APP_SECRET: z.string().optional(),
  WHATSAPP_VERIFY_TOKEN: z.string().optional(),
  WHATSAPP_TEMPLATE_PREFIX: z.string().optional(),
  SMS_AUTH_KEY: z.string().optional(),
  SMS_SENDER_ID: z.string().optional(),
  SMS_DLT_TEMPLATES: z.string().optional(),
  SMTP_URL: z.string().optional(),
  EMAIL_FROM: z.string().optional(),
  S3_BUCKET: z.string().optional(),
  S3_REGION: z.string().optional(),
  S3_ENDPOINT: z.string().optional(),
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),
  S3_FORCE_PATH_STYLE: z.string().optional(),
  /** Explicit opt-in to run production with mock providers (demo/staging only). */
  ALLOW_MOCK_PROVIDERS: z.enum(['true', 'false']).default('false'),
});

export type Env = z.infer<typeof zEnv>;

export function loadEnv(overrides: Partial<Record<keyof Env, string>> = {}): Env {
  const parsed = zEnv.safeParse({ ...process.env, ...overrides });
  if (!parsed.success) {
    const fields = parsed.error.issues.map((i) => i.path.join('.')).join(', ');
    throw new Error(`Invalid environment configuration: ${fields}`);
  }
  const env = parsed.data;
  if (env.NODE_ENV === 'production') assertProductionSafe(env);
  return env;
}

/** Refuses to boot production with development secrets or (unless opted in) mock providers. */
export function assertProductionSafe(env: Env): void {
  const problems: string[] = [];
  const devValue = (v: string | undefined) => !v || /^(dev-|mock-)/.test(v) || v === 'ZGV2LW9ubHktZmllbGQta2V5LTMyLWJ5dGVzLWxvbmch';
  if (devValue(env.JWT_ACCESS_SECRET)) problems.push('JWT_ACCESS_SECRET');
  if (devValue(env.OTP_PEPPER)) problems.push('OTP_PEPPER');
  if (devValue(env.FIELD_ENCRYPTION_KEY)) problems.push('FIELD_ENCRYPTION_KEY');
  if (devValue(env.FILE_URL_SECRET)) problems.push('FILE_URL_SECRET');
  if (env.PAYMENT_PROVIDER !== 'mock' && devValue(env.PAYMENT_WEBHOOK_SECRET)) problems.push('PAYMENT_WEBHOOK_SECRET');
  if (!env.WEB_ORIGIN.startsWith('https://')) problems.push('WEB_ORIGIN (https required)');
  if (env.AI_PROVIDER === 'anthropic' && !env.ANTHROPIC_API_KEY) problems.push('ANTHROPIC_API_KEY (AI_PROVIDER=anthropic)');
  if (env.AI_PROVIDER === 'mock' && env.ALLOW_MOCK_PROVIDERS !== 'true') problems.push('AI_PROVIDER=mock (use anthropic or off)');
  if (env.VIRUS_SCANNER === 'off' && env.ALLOW_UNSCANNED_UPLOADS !== 'true') problems.push('VIRUS_SCANNER=off (run the clamav sidecar, or set ALLOW_UNSCANNED_UPLOADS=true)');
  if (env.ALLOW_MOCK_PROVIDERS !== 'true') {
    if (env.VIRUS_SCANNER === 'mock') problems.push('VIRUS_SCANNER=mock (use clamd)');
    for (const k of ['PAYMENT_PROVIDER', 'WHATSAPP_PROVIDER', 'SMS_PROVIDER', 'EMAIL_PROVIDER'] as const) {
      if (env[k] === 'mock') problems.push(`${k}=mock (set ALLOW_MOCK_PROVIDERS=true for a demo deployment)`);
    }
  }
  if (problems.length) throw new Error(`Refusing to start in production: ${problems.join(', ')}`);
}

export const ENV = Symbol('ENV');
