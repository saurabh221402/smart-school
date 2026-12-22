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
  STORAGE_LOCAL_DIR: z.string().default('.data/files'),
  ANALYTICS_PROVIDER: z.string().default('noop'),
  PAYMENT_WEBHOOK_SECRET: z.string().default('mock-webhook-secret'),
  FILE_URL_SECRET: z.string().default('dev-file-secret'),
  VAPID_PUBLIC_KEY: z.string().optional(),
  VAPID_PRIVATE_KEY: z.string().optional(),
  VAPID_SUBJECT: z.string().optional(),
});

export type Env = z.infer<typeof zEnv>;

export function loadEnv(overrides: Partial<Record<keyof Env, string>> = {}): Env {
  const parsed = zEnv.safeParse({ ...process.env, ...overrides });
  if (!parsed.success) {
    const fields = parsed.error.issues.map((i) => i.path.join('.')).join(', ');
    throw new Error(`Invalid environment configuration: ${fields}`);
  }
  const env = parsed.data;
  if (env.NODE_ENV === 'production' && env.JWT_ACCESS_SECRET.startsWith('dev-only')) {
    throw new Error('Refusing to start in production with a development secret');
  }
  return env;
}

export const ENV = Symbol('ENV');
