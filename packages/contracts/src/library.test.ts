import { describe, expect, it } from 'vitest';
import { daysLate, normalizeIsbn } from './library';

describe('FR-LIB-01 library helpers', () => {
  it('validates ISBN-10 and ISBN-13', () => {
    expect(normalizeIsbn('978-81-7450-497-5')).toBe('9788174504975');
    expect(normalizeIsbn('9788174504976')).toBeNull();
    expect(normalizeIsbn('0-306-40615-2')).toBe('0306406152');
    expect(normalizeIsbn('080442957X')).toBe('080442957X');
    expect(normalizeIsbn('12345')).toBeNull();
  });
  it('counts days late', () => {
    expect(daysLate('2026-12-10', '2026-12-10')).toBe(0);
    expect(daysLate('2026-12-10', '2026-12-05')).toBe(0);
    expect(daysLate('2026-12-10', '2026-12-17')).toBe(7);
    expect(daysLate('2026-02-27', '2026-03-02')).toBe(3);
  });
});
