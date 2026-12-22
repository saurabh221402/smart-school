import { describe, expect, it } from 'vitest';
import { allocatePayment, amountInWords, applyConcession, buildPlan, computeFine, financialYear } from './fees';

describe('FR-FEE-00 buildPlan', () => {
  it('splits recurring heads across quarterly installments and puts one-time heads in the first', () => {
    const plan = buildPlan({ preset: 'quarterly', yearStartsOn: '2026-04-01', dueDay: 10, heads: [{ headId: 't', amount: 100_001, frequency: 'recurring' }, { headId: 'a', amount: 5_000, frequency: 'once' }] });
    expect(plan.map((p) => p.dueOn)).toEqual(['2026-04-10', '2026-07-10', '2026-10-10', '2027-01-10']);
    const tuition = plan.map((p) => p.lines.find((l) => l.headId === 't')!.amount);
    expect(tuition.reduce((a, b) => a + b, 0)).toBe(100_001);
    expect(plan[0]!.lines.find((l) => l.headId === 'a')!.amount).toBe(5_000);
    expect(plan[1]!.lines.find((l) => l.headId === 'a')).toBeUndefined();
  });
  it('clamps the due day to short months', () => {
    const plan = buildPlan({ preset: 'monthly', yearStartsOn: '2026-04-01', dueDay: 31, heads: [{ headId: 't', amount: 1200, frequency: 'recurring' }] });
    expect(plan.find((p) => p.dueOn.startsWith('2027-02'))!.dueOn).toBe('2027-02-28');
  });
});

describe('FR-FEE-06 allocatePayment (property)', () => {
  it('always allocates exactly the payment, oldest first, never above a balance', () => {
    for (let run = 0; run < 500; run++) {
      const invoices = Array.from({ length: 1 + Math.floor(Math.random() * 6) }, (_, i) => ({ id: String(i), balance: Math.floor(Math.random() * 50_000) }));
      const due = invoices.reduce((s, i) => s + i.balance, 0);
      if (due === 0) continue;
      const amount = 1 + Math.floor(Math.random() * due);
      const alloc = allocatePayment(amount, invoices);
      expect(alloc.reduce((s, a) => s + a.amount, 0)).toBe(amount);
      for (const a of alloc) expect(a.amount).toBeLessThanOrEqual(invoices.find((i) => i.id === a.invoiceId)!.balance);
      const firstPartial = alloc.findIndex((a) => a.amount < invoices.find((i) => i.id === a.invoiceId)!.balance);
      if (firstPartial >= 0) expect(firstPartial).toBe(alloc.length - 1);
    }
  });
  it('rejects more than is due', () => {
    expect(() => allocatePayment(101, [{ id: 'a', balance: 100 }])).toThrow('AMOUNT_EXCEEDS_DUE');
  });
});

describe('FR-FEE-05 computeFine', () => {
  it('per day with grace and cap', () => {
    expect(computeFine({ type: 'per_day', amount: 1000, graceDays: 5 }, '2026-07-10', '2026-07-15')).toBe(0);
    expect(computeFine({ type: 'per_day', amount: 1000, graceDays: 5 }, '2026-07-10', '2026-07-20')).toBe(5000);
    expect(computeFine({ type: 'per_day', amount: 1000, graceDays: 0, cap: 20000 }, '2026-07-10', '2026-09-10')).toBe(20000);
  });
  it('slabs pick the highest reached', () => {
    const rule = { type: 'slab' as const, amount: 0, graceDays: 0, slabs: [{ afterDays: 1, amount: 10000 }, { afterDays: 30, amount: 25000 }] };
    expect(computeFine(rule, '2026-07-10', '2026-07-20')).toBe(10000);
    expect(computeFine(rule, '2026-07-10', '2026-08-20')).toBe(25000);
  });
});

describe('FR-FEE-04 applyConcession', () => {
  it('percent on chosen heads only', () => {
    expect(applyConcession([{ headId: 't', amount: 10000 }, { headId: 'x', amount: 5000 }], { mode: 'percent', value: 1000, headIds: ['t'] })).toEqual([1000, 0]);
  });
  it('fixed amount spread proportionally, never above the lines', () => {
    const r = applyConcession([{ headId: 'a', amount: 3000 }, { headId: 'b', amount: 1000 }], { mode: 'fixed', value: 2001, headIds: [] });
    expect(r.reduce((s, x) => s + x, 0)).toBe(2001);
    expect(applyConcession([{ headId: 'a', amount: 100 }], { mode: 'fixed', value: 500, headIds: [] })).toEqual([100]);
  });
});

describe('FR-FEE-08 amountInWords and FY', () => {
  it('uses lakh and crore', () => {
    expect(amountInWords(1250000)).toBe('Twelve Thousand Five Hundred Rupees Only');
    expect(amountInWords(12345678950)).toBe('Twelve Crore Thirty Four Lakh Fifty Six Thousand Seven Hundred Eighty Nine Rupees and Fifty Paise Only');
    expect(amountInWords(0)).toBe('Zero Rupees Only');
  });
  it('financial year', () => {
    expect(financialYear('2026-12-23')).toBe('2026-27');
    expect(financialYear('2027-03-31')).toBe('2026-27');
    expect(financialYear('2027-04-01')).toBe('2027-28');
  });
});
