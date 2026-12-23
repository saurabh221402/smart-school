import { describe, expect, it } from 'vitest';
import { DEFAULT_PAY_COMPONENTS, bankCsv, computePay, daysInMonth } from './payroll';

const line = (r: ReturnType<typeof computePay>, code: string) => r.lines.find((l) => l.code === code)?.amount;

describe('FR-PAY-01 salary computation', () => {
  it('computes earnings, PF cap, ESI threshold and PT on a full month', () => {
    const r = computePay({ monthlyBasic: 20000_00, components: DEFAULT_PAY_COMPONENTS, daysInMonth: 30, lopDays: 0 });
    expect(line(r, 'HRA')).toBe(8000_00);
    expect(line(r, 'DA')).toBe(2000_00);
    expect(line(r, 'CONV')).toBe(1600_00);
    expect(r.gross).toBe(31600_00);
    expect(line(r, 'PF')).toBe(1800_00); // 12% of 20,000 = 2,400, capped at 1,800
    expect(line(r, 'ESI')).toBeUndefined(); // gross above 21,000
    expect(line(r, 'PT')).toBe(200_00);
    expect(r.net).toBe(31600_00 - 2000_00);
  });

  it('applies ESI under the wage ceiling and per-person TDS', () => {
    const r = computePay({ monthlyBasic: 10000_00, components: DEFAULT_PAY_COMPONENTS, overrides: { TDS: 500_00 }, daysInMonth: 30, lopDays: 0 });
    expect(r.earnedGross).toBe(16600_00);
    expect(line(r, 'ESI')).toBe(12450); // 0.75% of 16,600
    expect(line(r, 'PF')).toBe(1200_00);
    expect(line(r, 'TDS')).toBe(500_00);
  });

  it('FR-PAY-02 deducts leave without pay pro rata and adds arrears', () => {
    const r = computePay({ monthlyBasic: 20000_00, components: DEFAULT_PAY_COMPONENTS, daysInMonth: 30, lopDays: 3, arrears: 1500_00 });
    expect(line(r, 'LWP')).toBe(3160_00);
    expect(line(r, 'ARREARS')).toBe(1500_00);
    expect(line(r, 'PF')).toBe(1800_00); // 12% of 18,000 still above the cap
    expect(r.gross).toBe(31600_00 + 1500_00);
    expect(r.net).toBe(r.gross - r.deductions);
    const whole = computePay({ monthlyBasic: 20000_00, components: [], daysInMonth: 30, lopDays: 40 });
    expect(whole.net).toBe(0);
  });

  it('knows month lengths and writes a bank CSV', () => {
    expect(daysInMonth('2027-02')).toBe(28);
    expect(daysInMonth('2028-02')).toBe(29);
    expect(daysInMonth('2026-12')).toBe(31);
    expect(bankCsv([{ name: 'Neha, Gupta', accountNumber: '123456789012', ifsc: 'HDFC0001234', amount: 2960000, narration: 'Salary 2026-12' }])).toBe(
      'Beneficiary Name,Account Number,IFSC,Amount,Narration\r\n"Neha, Gupta",123456789012,HDFC0001234,29600.00,Salary 2026-12\r\n',
    );
  });
});
