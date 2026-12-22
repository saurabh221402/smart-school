import { describe, expect, it } from 'vitest';
import { todayIsoIn } from './time';

describe('branch-local dates (PRD 13)', () => {
  it('uses the IST date even when UTC is still on the previous day', () => {
    // 22 Dec 21:52 UTC = 23 Dec 03:22 IST
    expect(todayIsoIn('Asia/Kolkata', new Date('2026-12-22T21:52:00Z'))).toBe('2026-12-23');
    expect(todayIsoIn('UTC', new Date('2026-12-22T21:52:00Z'))).toBe('2026-12-22');
  });
});
