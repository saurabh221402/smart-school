import pino from 'pino';

export const logger = pino({
  level: process.env.LOG_LEVEL ?? 'info',
  redact: { paths: ['*.mobile', '*.phone', '*.email', '*.code', '*.token', '*.password'], censor: '[redacted]' },
  ...(process.env.NODE_ENV === 'development' ? { transport: { target: 'pino-pretty', options: { singleLine: true } } } : {}),
});
