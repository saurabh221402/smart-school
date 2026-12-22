import { describe, expect, it } from 'vitest';
import { nextSendTime } from './messaging';

describe('quiet hours (FR-FEE-09)', () => {
  const quiet = { start: '21:00', end: '08:00' };
  it('sends immediately outside quiet hours', () => {
    const now = new Date('2026-12-23T06:30:00Z'); // 12:00 IST
    expect(nextSendTime(now, quiet)).toEqual(now);
  });
  it('defers to 08:00 IST when inside quiet hours', () => {
    const now = new Date('2026-12-23T17:30:00Z'); // 23:00 IST
    const at = nextSendTime(now, quiet);
    expect(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(at)).toBe('08:00');
  });
});
