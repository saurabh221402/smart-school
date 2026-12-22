# 0009 — Attendance and messaging (M3)

**Status:** accepted · 2026-12-23

**Attendance**

| Topic | Decision |
| --- | --- |
| Sessions | One `attendance_sessions` row per (section, date, slot). Daily mode uses slot `day`; twice-daily and period-wise add slots later without a migration (FR-ATT-00). |
| Save payload | Lists only the exceptions (absent, late, half-day, leave). Everyone else is present, so a 40-student save is a few hundred bytes (FR-ATT-01). |
| Percentage | present = 1, late = 1, half day = 0.5, absent = 0, on leave = 0 (`ATTENDANCE_WEIGHT`). Holidays and weekly offs have no sessions, so they are excluded automatically. Revisit per school if needed. |
| Working days | Holidays (`type=holiday`) block marking. `attendance.weeklyOffDays` defaults to Sunday. A `working_saturday` entry overrides a weekly off. |
| Edit window | Teachers (scope A) mark and edit only today, and only their class-teacher sections. Scope B (principal, office) can edit past days; those edits are audited with before/after values. |
| Absence alerts | Queued in the same transaction as the save, only for today, once per mark (`alerted_at`). If a student is switched back to present within `attendance.correctionWindowMinutes`, a correction message goes out. |

**Messaging**

| Topic | Decision |
| --- | --- |
| Log and queue | `messages` is both the delivery log and the queue. Every message has an idempotency key unique per organization, so retries and repeated saves never double-send. |
| Dispatch | The worker claims queued messages with `SKIP LOCKED` and a 2-minute lease. Critical messages go first. |
| Credits | Charged per message to `credit_ledger`. At zero balance only critical templates (OTP, receipts, emergency) are sent, recorded as `overage`. |
| SMS fallback | An SMS goes out when WhatsApp is not delivered within 10 minutes or fails. It is a new message linked by `fallback_of_id`. |
| Quiet hours | Applied when the message is queued (`available_at`) for templates marked `quietHours`. Alerts and emergencies ignore quiet hours. |
| Templates | Registered in `@smartschool/contracts`. Text comes from i18n `messages.*` in the recipient's language. WhatsApp provider template IDs belong to the real adapter's configuration. |

**Inbox.** `action_items` holds anything awaiting a person or a role in a branch. A unique dedupe key per item stops scheduled jobs from creating duplicates.

**Notices.** Notices resolve to recipients when they are sent: guardians of active students in the target, and/or staff. Scheduled notices are outbox events with a future `available_at`.
