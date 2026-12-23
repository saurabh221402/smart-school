import { z } from 'zod';

/** FR-FEE-13 ledger mapping for Tally Prime (names must match the company's ledgers, or import the masters file once). */
export const zTallySettings = z.object({
  company: z.string().trim().max(100).default(''),
  cashLedger: z.string().trim().min(1).max(100).default('Cash'),
  bankLedger: z.string().trim().min(1).max(100).default('Bank Account'),
  gatewayLedger: z.string().trim().min(1).max(100).default('Online Fee Collections'),
  incomeGroup: z.string().trim().min(1).max(100).default('Indirect Incomes'),
  /** Fee head code → income ledger; unmapped heads use the head's own name. */
  headLedgers: z.record(z.string().max(20), z.string().trim().min(1).max(100)).default({}),
});
export type TallySettings = z.infer<typeof zTallySettings>;

export interface TallyVoucher { date: string; number: string; narration: string; debitLedger: string; credits: Array<{ ledger: string; amount: number }> }

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
const rupees = (paise: number) => (paise / 100).toFixed(2);
const envelope = (company: string, report: string, body: string) => `<?xml version="1.0" encoding="UTF-8"?>
<ENVELOPE>
 <HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER>
 <BODY>
  <IMPORTDATA>
   <REQUESTDESC><REPORTNAME>${report}</REPORTNAME>${company ? `<STATICVARIABLES><SVCURRENTCOMPANY>${esc(company)}</SVCURRENTCOMPANY></STATICVARIABLES>` : ''}</REQUESTDESC>
   <REQUESTDATA>
${body}
   </REQUESTDATA>
  </IMPORTDATA>
 </BODY>
</ENVELOPE>
`;

/**
 * Receipt vouchers: debit the cash/bank/gateway ledger, credit income ledgers. Tally signs debits
 * negative with ISDEEMEDPOSITIVE Yes; the voucher balances exactly because credits are split from
 * the same paise.
 */
export function tallyVouchersXml(company: string, vouchers: TallyVoucher[]): string {
  const body = vouchers
    .map((v) => {
      const total = v.credits.reduce((t, c) => t + c.amount, 0);
      const credits = v.credits
        .filter((c) => c.amount !== 0)
        .map((c) => `     <ALLLEDGERENTRIES.LIST><LEDGERNAME>${esc(c.ledger)}</LEDGERNAME><ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE><AMOUNT>${rupees(c.amount)}</AMOUNT></ALLLEDGERENTRIES.LIST>`)
        .join('\n');
      return `    <TALLYMESSAGE xmlns:UDF="TallyUDF">
     <VOUCHER VCHTYPE="Receipt" ACTION="Create">
     <DATE>${v.date.replace(/-/g, '')}</DATE>
     <VOUCHERTYPENAME>Receipt</VOUCHERTYPENAME>
     <VOUCHERNUMBER>${esc(v.number)}</VOUCHERNUMBER>
     <NARRATION>${esc(v.narration)}</NARRATION>
     <ALLLEDGERENTRIES.LIST><LEDGERNAME>${esc(v.debitLedger)}</LEDGERNAME><ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE><AMOUNT>-${rupees(total)}</AMOUNT></ALLLEDGERENTRIES.LIST>
${credits}
     </VOUCHER>
    </TALLYMESSAGE>`;
    })
    .join('\n');
  return envelope(company, 'Vouchers', body);
}

/** One-time masters: income ledgers under the chosen group (cash/bank ledgers usually exist already). */
export function tallyMastersXml(company: string, ledgers: Array<{ name: string; parent: string }>): string {
  const body = ledgers
    .map((l) => `    <TALLYMESSAGE xmlns:UDF="TallyUDF">
     <LEDGER NAME="${esc(l.name)}" ACTION="Create"><NAME.LIST><NAME>${esc(l.name)}</NAME></NAME.LIST><PARENT>${esc(l.parent)}</PARENT></LEDGER>
    </TALLYMESSAGE>`)
    .join('\n');
  return envelope(company, 'All Masters', body);
}

/**
 * Splits a payment over income ledgers: each allocation is spread over its invoice's lines in
 * proportion to their net amounts; rounding goes to the largest line so totals match to the paisa.
 */
export function splitToLedgers(allocations: Array<{ amount: number; lines: Array<{ ledger: string; net: number }> }>): Array<{ ledger: string; amount: number }> {
  const out = new Map<string, number>();
  for (const a of allocations) {
    const lines = a.lines.filter((l) => l.net > 0);
    const base = lines.reduce((t, l) => t + l.net, 0);
    if (!lines.length || base <= 0) {
      out.set('Fee Income', (out.get('Fee Income') ?? 0) + a.amount);
      continue;
    }
    let given = 0;
    const shares = lines.map((l) => {
      const v = Math.floor((a.amount * l.net) / base);
      given += v;
      return { ledger: l.ledger, v };
    });
    const largest = shares.reduce((m, s, i) => (s.v > shares[m]!.v ? i : m), 0);
    shares[largest]!.v += a.amount - given;
    for (const s of shares) out.set(s.ledger, (out.get(s.ledger) ?? 0) + s.v);
  }
  return [...out].map(([ledger, amount]) => ({ ledger, amount }));
}
