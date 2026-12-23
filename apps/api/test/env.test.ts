import { describe, expect, it } from 'vitest';
import { loadEnv } from '../src/config/env';

const strong = {
  NODE_ENV: 'production',
  AI_PROVIDER: 'off',
  VIRUS_SCANNER: 'clamd',
  DATABASE_APP_URL: 'postgresql://app:pw@db:5432/ss',
  WEB_ORIGIN: 'https://app.smartschool.in',
  JWT_ACCESS_SECRET: 'x'.repeat(48),
  OTP_PEPPER: 'p'.repeat(24),
  FIELD_ENCRYPTION_KEY: 'k'.repeat(44),
  FILE_URL_SECRET: 'f'.repeat(32),
  PAYMENT_WEBHOOK_SECRET: 'w'.repeat(32),
  PAYMENT_PROVIDER: 'razorpay',
  WHATSAPP_PROVIDER: 'meta',
  SMS_PROVIDER: 'msg91',
  EMAIL_PROVIDER: 'smtp',
} as const;

describe('PRD 10.3 #5 production configuration guard', () => {
  it('accepts strong secrets and real providers', () => {
    expect(loadEnv(strong).NODE_ENV).toBe('production');
  });

  it('refuses development secrets, http origins and silent mock providers', () => {
    expect(() => loadEnv({ ...strong, JWT_ACCESS_SECRET: 'dev-only-access-secret-change-me-0123456789abcdef' })).toThrow(/JWT_ACCESS_SECRET/);
    expect(() => loadEnv({ ...strong, FILE_URL_SECRET: 'dev-file-secret' })).toThrow(/FILE_URL_SECRET/);
    expect(() => loadEnv({ ...strong, WEB_ORIGIN: 'http://app.smartschool.in' })).toThrow(/WEB_ORIGIN/);
    expect(() => loadEnv({ ...strong, PAYMENT_PROVIDER: 'mock' })).toThrow(/PAYMENT_PROVIDER=mock/);
    expect(loadEnv({ ...strong, PAYMENT_PROVIDER: 'mock', ALLOW_MOCK_PROVIDERS: 'true' }).PAYMENT_PROVIDER).toBe('mock');
  });
  it('M9 refuses mock AI or Claude without a key in production', () => {
    expect(() => loadEnv({ ...strong, AI_PROVIDER: 'mock' })).toThrow(/AI_PROVIDER=mock/);
    expect(() => loadEnv({ ...strong, AI_PROVIDER: 'anthropic' })).toThrow(/ANTHROPIC_API_KEY/);
    expect(loadEnv({ ...strong, AI_PROVIDER: 'anthropic', ANTHROPIC_API_KEY: 'sk-ant-test' }).AI_MODEL).toBe('claude-opus-5-5');
  });
  it('PRD-10.3-7 refuses unscanned or mock-scanned uploads in production unless accepted explicitly', () => {
    expect(() => loadEnv({ ...strong, VIRUS_SCANNER: 'off' })).toThrow(/VIRUS_SCANNER=off/);
    expect(() => loadEnv({ ...strong, VIRUS_SCANNER: 'mock' })).toThrow(/VIRUS_SCANNER=mock/);
    expect(loadEnv({ ...strong, VIRUS_SCANNER: 'off', ALLOW_UNSCANNED_UPLOADS: 'true' }).VIRUS_SCANNER).toBe('off');
  });
});
