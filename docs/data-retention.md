# Data retention schedule (PRD 10.4)

smartSchool processes data on behalf of the school (data fiduciary). Periods below are defaults;
a school's contract can shorten them. "Archive" means hidden from daily use and kept read-only;
nothing is hard-deleted by application code except where stated.

| Data | Kept for | Then |
| --- | --- | --- |
| Student profile, enrolments, guardians | While enrolled + 7 years after leaving (TC records, re-admission, board queries) | Archived; deleted on school's written request after the period |
| Attendance marks | Current year + 7 years | Aggregates kept; detail deleted |
| Marks and report cards (M6) | Permanent for the school (academic record) | — |
| Fee invoices, payments, receipts | 8 years from end of financial year (Income Tax Act / GST record keeping) | Deleted |
| Webhook events (raw gateway payloads) | 8 years (payment evidence) | Deleted |
| Messages log (WhatsApp/SMS/email) | 2 years | Deleted; credit ledger kept with the fee records period |
| Audit logs | 8 years, append-only | Deleted |
| Uploaded documents (birth certificate, photos) | Same as student profile | Deleted with the profile |
| Enquiries (admissions CRM) | 2 years if not admitted | Deleted |
| Bus GPS points (transport) | 30 days | Deleted every 30 minutes by the worker |
| AI questions (`ai_usage.question`) | 90 days | Text cleared; token counts kept for usage billing |
| Push subscriptions | Until the browser reports them gone, or 1 year unused | Deleted |
| Sessions / refresh tokens | 30 days | Deleted |
| OTPs, invitation tokens | Until used or expired (5 min / 7 days); stored as hashes | Deleted |
| Backups | 14 days (stage 1) | Rotated |
| A school that leaves | Export provided on request; data kept 90 days after contract end (FR-BIL-03) | Deleted with written confirmation |

Deletion jobs for the rows marked "Deleted" run from the worker; each run writes an audit entry
with counts, never contents. Requests from a guardian to correct data go to the school, which
edits through the app (audited).
