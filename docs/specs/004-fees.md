# 004 — M4 Fees and certificates

- **Requirement IDs:** FR-FEE-00..09, 11, 12; FR-CRT-01.
- **Screens:**

  | Screen | What it covers |
  | --- | --- |
  | /fees | Counter: search → dues → mode → collect → receipt |
  | /fees/day | Receipts, cheques, day close |
  | /fees/setup | Heads, structure wizard with live preview, assign, fine rule simulator |
  | /fees/reports | Defaulters with ageing, export and bulk reminder; collection by day/mode/head; outstanding by class |
  | /fees/receipts/[id] | Print view |
  | /r/[token] | Public receipt verification |
  | /pay, /pay/return | Parent payment |
  | Student profile | Fees card, concession request, certificates |
  | /certificates/[id] | Printable certificate |

- **API:** `/fees/*`, `/certificates*`, `/webhooks/payments/:provider`, `/receipts/verify/:token`.
- **Worker:** fines, reminders, reconciliation.

**Acceptance tests:**

| Criterion | Test |
| --- | --- |
| Gap-free invoice numbers; re-assigning creates nothing | fees.test.ts |
| Structure edits affect future unpaid installments only | fees.test.ts |
| Collection requires an idempotency key, allocates oldest first, allows partial payment, replays safely; receipt message queued | fees.test.ts |
| Overpayment rejected; teachers forbidden | fees.test.ts |
| Cheque bounce reopens dues and adds the charge | fees.test.ts |
| Concession needs approval, inbox approve; owner level enforced | fees.test.ts |
| Online: server-computed amount; bad signature refused; paid only via webhook, once | fees.test.ts |
| Reminders once per day; reports and Excel export | fees.test.ts |
| Certificates with serials and verification; TC only after leaving with dues cleared | fees.test.ts |
| Day close records the difference, locks collection; post-close cancel needs the principal | fees.test.ts |
| Fines per day with grace and cap; waived fines untouched | worker fees.test.ts |
| Reconciliation matches settlements and flags unsettled payments | worker fees.test.ts |
| Allocation sum invariant (property), fines, concessions, amount in words | contracts fees.test.ts |

- **Measured in the browser:**
  - Counter (1280 px): type name → Enter → Collect → receipt.
  - Parent (360 px): Pay → gateway → verified webhook → receipt shown.
- **Out of scope:**
  - Refunds and credit notes (FR-FEE-10, M7)
  - Tally export (FR-FEE-13, M8)
  - Split settlement per branch (FR-FEE-14, M8)
