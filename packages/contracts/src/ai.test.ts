import { describe, expect, it } from 'vitest';
import { feeRisk, redactContacts } from './ai';

const base = { pastDue: 0, paidLate: 0, avgDaysLate: 0, overdueAmount: 0, oldestOverdueDays: 0, bouncedCheques: 0, upcomingAmount: 500000 };

describe('FR-AI-03 fee-default risk', () => {
  it('is low for a family that always pays on time', () => {
    expect(feeRisk({ ...base, pastDue: 3 })).toEqual({ score: 0, level: 'low', reasons: [], suggestion: 'none' });
  });
  it('explains a high risk and suggests a call', () => {
    const r = feeRisk({ ...base, pastDue: 3, paidLate: 3, avgDaysLate: 40, overdueAmount: 250000, oldestOverdueDays: 75, bouncedCheques: 1 });
    expect(r.level).toBe('high');
    expect(r.suggestion).toBe('call');
    expect(r.reasons.map((x) => x.key)).toEqual(['always_late', 'currently_overdue', 'long_overdue', 'bounced']);
  });
  it('suggests a reminder for a single current overdue', () => {
    expect(feeRisk({ ...base, pastDue: 2, overdueAmount: 100000, oldestOverdueDays: 10 })).toMatchObject({ level: 'low' });
    expect(feeRisk({ ...base, pastDue: 2, paidLate: 1, overdueAmount: 100000, oldestOverdueDays: 12 })).toMatchObject({ level: 'medium', suggestion: 'reminder' });
  });
});

describe('AI privacy', () => {
  it('redacts mobiles and emails', () => {
    expect(redactContacts('Call +91 9876543210 or 9123456789, mail a.b@school.in')).toBe('Call [mobile] or [mobile], mail [email]');
  });
});
