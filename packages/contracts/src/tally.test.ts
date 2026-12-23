import { describe, expect, it } from 'vitest';
import { splitToLedgers, tallyMastersXml, tallyVouchersXml } from './tally';

describe('FR-FEE-13 Tally export', () => {
  it('splits a payment over fee-head ledgers to the paisa', () => {
    const r = splitToLedgers([{ amount: 10000, lines: [{ ledger: 'Tuition Fee', net: 20000 }, { ledger: 'Lab Fee', net: 10000 }] }]);
    expect(r).toEqual([{ ledger: 'Tuition Fee', amount: 6667 }, { ledger: 'Lab Fee', amount: 3333 }]);
    expect(r.reduce((t, x) => t + x.amount, 0)).toBe(10000);
  });
  it('writes balanced receipt vouchers with escaped text', () => {
    const xml = tallyVouchersXml('Green Valley & Co', [{ date: '2026-12-23', number: 'RCPT/MAIN/2026-27/000001', narration: 'Fee from Aarav <5-A>', debitLedger: 'Cash', credits: [{ ledger: 'Tuition Fee', amount: 250050 }, { ledger: 'Transport Fee', amount: 100000 }] }]);
    expect(xml).toContain('<SVCURRENTCOMPANY>Green Valley &amp; Co</SVCURRENTCOMPANY>');
    expect(xml).toContain('<DATE>20261223</DATE>');
    expect(xml).toContain('<LEDGERNAME>Cash</LEDGERNAME><ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE><AMOUNT>-3500.50</AMOUNT>');
    expect(xml).toContain('<LEDGERNAME>Tuition Fee</LEDGERNAME><ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE><AMOUNT>2500.50</AMOUNT>');
    expect(xml).toContain('Fee from Aarav &lt;5-A&gt;');
    expect(tallyMastersXml('', [{ name: 'Tuition Fee', parent: 'Indirect Incomes' }])).toContain('<LEDGER NAME="Tuition Fee" ACTION="Create">');
  });
});
