import { describe, expect, it } from 'vitest';
import { commissionFor, annualQuote, billableStudents, gst, monthsLeft, proration, trialStage } from './billing';
import { financialYear } from './fees';

const growth = { key: 'growth', name: 'Growth', pricePerStudent: 17_900, minStudents: 150, maxStudents: null };

describe('FR-BIL-02/04 quotes and GST', () => {
  it('bills at least the plan minimum per branch', () => {
    expect(billableStudents(growth, 90)).toBe(150);
    expect(billableStudents(growth, 600)).toBe(600);
    expect(billableStudents({ ...growth, pricePerStudent: 0 }, 60)).toBe(60);
  });

  it('PRD 5.3 example: 600 students on Growth = ₹1,07,400 + GST', () => {
    const q = annualQuote({ plan: growth, branches: [{ id: 'b', name: 'Main', students: 600 }], sellerState: 'Delhi', buyerState: 'Delhi' });
    expect(q.subtotal).toBe(1_07_400_00);
    expect(q.cgst + q.sgst).toBe(19_332_00);
    expect(q.igst).toBe(0);
    expect(q.total).toBe(1_26_732_00);
  });

  it('uses IGST across states and applies discounts before tax', () => {
    const q = annualQuote({ plan: growth, branches: [{ id: 'b', name: 'Main', students: 600 }], discountPct: 20, sellerState: 'Delhi', buyerState: 'Uttar Pradesh' });
    expect(q.discount).toBe(21_480_00);
    expect(q.igst).toBe(Math.round(85_920_00 * 0.18));
    expect(q.cgst).toBe(0);
    expect(gst(101, 'X', 'X')).toEqual({ cgst: 9, sgst: 9, igst: 0 });
  });
});

describe('FR-BIL-02 proration', () => {
  it('bills extra students only past 5%, by remaining months', () => {
    expect(proration({ billed: 600, active: 620, pricePerStudent: 17_900, today: '2026-10-10', periodEnd: '2027-03-31' }).amount).toBe(0);
    const p = proration({ billed: 600, active: 640, pricePerStudent: 17_900, today: '2026-10-10', periodEnd: '2027-03-31' });
    expect(p).toMatchObject({ extra: 40, months: 6 });
    expect(p.amount).toBe(Math.round((40 * 17_900 * 6) / 12));
    expect(monthsLeft('2027-04-01', '2027-03-31')).toBe(0);
  });
});

describe('FR-BIL-03/04 trial stages and numbering', () => {
  it('trial → read-only for 15 days → cancelled', () => {
    expect(trialStage('trial', '2026-12-31', '2026-12-21')).toEqual({ kind: 'trial', daysLeft: 10 });
    expect(trialStage('trial', '2026-12-31', '2027-01-05')).toEqual({ kind: 'read_only', daysLeft: 10 });
    expect(trialStage('read_only', '2026-12-31', '2027-01-20')).toEqual({ kind: 'cancelled' });
    expect(trialStage('active', null, '2027-01-20')).toEqual({ kind: 'active' });
  });

  it('financial year runs April to March', () => {
    expect(financialYear('2027-03-31')).toBe('2026-27');
    expect(financialYear('2027-04-01')).toBe('2027-28');
  });
});

describe('FR-BIL-09 partner commission', () => {
  it('is a share of the pre-GST amount after discount, in whole paise', () => {
    expect(commissionFor(100_000_00, 10_000_00, 1500)).toBe(13_500_00);
    expect(commissionFor(999, 0, 1000)).toBe(99);
    expect(commissionFor(1000, 2000, 1000)).toBe(0);
  });
});
