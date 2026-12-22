# 0010 — Fees, payments and parent membership (M4)

**Status:** accepted · 2026-12-23

**Fees**

| Topic | Decision |
| --- | --- |
| Shared rules | Pure functions in `@smartschool/contracts/fees`: installment building from presets, oldest-first allocation, fines, concessions, amount in words. The web preview, the API and the worker run the same code. A property test checks that allocations always sum to the payment. |
| Invoices | One per installment per student. Numbers `INV/{BRANCH}/{YEAR}/{SEQ}` are reserved in blocks under a row lock, so they are gap-free even for 1,000+ students at once. |
| Receipts | `RCPT/{BRANCH}/{FY}/{SEQ}` per financial year. |
| Totals | Recomputed from lines (amount − concession) + fine − live allocations. Fines can be waived per invoice, and waivers are audited. |
| Structure changes | Apply only to future invoices with nothing paid. Paid history never changes (FR-FEE-02). |
| Concessions | Apply after approval, recomputed from all approved concessions on unpaid invoices. Owner approval is needed above `fees.concession.ownerApprovalAbovePaise`, based on the estimated amount. |
| Counter collection | Requires an `Idempotency-Key`. Replaying the same key returns the same receipt; reusing it with a different body is refused. A closed day blocks new collections. After close, only roles with `fees.refund` can cancel that day's receipts. |
| Cheques | A cheque counts as paid when received. A bounce reverses the allocations, cancels the receipt and adds `fees.chequeBounceChargePaise` to the oldest reopened invoice. |
| Online payments | A `pending` payment records the invoices chosen at checkout and an amount computed on the server. It becomes `success` only after a signature-verified webhook. Raw webhook events are stored in `webhook_events`, which is unique per event, so duplicate deliveries are no-ops. A gateway amount mismatch marks the payment failed. |
| Processing | Webhooks are processed inline (fast and idempotent) instead of in a job. If processing time grows, they can move to the outbox without changing the contract. |
| Worker jobs (IST) | Fines nightly at 00:30, reminders at 09:30, reconciliation at 06:00. Reconciliation flags settlements that match no payment, and payments not settled within 3 days, as accountant inbox items. |
| Receipts output | Print-optimised HTML with a QR code linking to a public verification page that shows the student's first name only. WhatsApp sends the link. Real PDF files (headless Chromium in the worker) arrive with report cards in M6. Until then, "Save as PDF" from the print view is the PDF. |

**Parents**

- A parent holds **one organization-wide** `parent` membership (`branch_id` NULL). Access (scope S) follows the guardian→student links, so children in different branches appear together.
- This replaces per-branch parent memberships from M2. The seed consolidates old ones by ending duplicates; nothing is deleted.
