import { describe, expect, it } from 'vitest';
import { createErrorReporter, scrub } from './errors';

describe('PRD 10.6 error tracking', () => {
  it('is off without a DSN', () => {
    expect(createErrorReporter({}, 'api').key).toBe('off');
  });

  it('drops request, user, breadcrumbs and extra, and masks contacts in messages', () => {
    const e = scrub({
      request: { data: 'x' }, user: { id: 'u' }, breadcrumbs: [{}], extra: { a: 1 },
      message: 'failed for 9876543210 a@b.in',
      exception: { values: [{ value: 'No guardian +91 9876543210 parent@school.in' }] },
    });
    expect(e).not.toHaveProperty('request');
    expect(e).not.toHaveProperty('user');
    expect(e).not.toHaveProperty('breadcrumbs');
    expect(e).not.toHaveProperty('extra');
    expect(e.message).toBe('failed for [mobile] [email]');
    expect(e.exception!.values![0]!.value).toBe('No guardian [mobile] [email]');
  });
});
