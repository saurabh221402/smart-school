# 003 — M3 Attendance and communication

- **Requirement IDs:** FR-ATT-00 (model), FR-ATT-01, 03–07; FR-COM-01–03, 05, 06, 08; FR-DSH-02 (inbox, first part).
- **Screens:**

  | Screen | What it covers |
  | --- | --- |
  | /attendance | Sections to mark, with marked/not-marked status |
  | /attendance/[sectionId] | One-tap marking |
  | /attendance/reports | Daily summary, monthly register (printable), low attendance |
  | /inbox | Inline approve/reject for leave; links to mark attendance |
  | /notices | Feed, compose, sent with read stats, emergency alert |
  | /calendar | Holidays and events |
  | Student profile | Attendance card and leave request for parents |
  | Settings | Credits card |

- **API:** `/attendance/*`, `/notices*`, `/calendar*`, `/inbox*`, `/credits`, `/platform/credits`.
- **Worker:**

  | Job | Schedule |
  | --- | --- |
  | Message dispatcher | Every loop |
  | SMS fallback | Every minute |
  | Attendance-not-marked reminders | Every 5 minutes |
  | Scheduled notices | Outbox |
  | Parent welcome | Outbox |

**Acceptance tests:**

| Criterion | Test |
| --- | --- |
| 40-student save payload under 5 KB; save + alert in one request | attendance.test.ts |
| Alerts in the guardian's language, sent once; correction within the window | attendance.test.ts |
| Teachers cannot edit past days or other sections; principal edits are audited | attendance.test.ts |
| Holidays and future dates rejected | attendance.test.ts |
| Parent leave → class teacher inbox → approve → on leave + message | attendance.test.ts |
| Reports scoped; parent sees only own child | attendance.test.ts |
| Notices: section targeting, teacher scope, read stats, scheduling | attendance.test.ts |
| Emergency: confirmation, role limit, all channels, critical | attendance.test.ts |
| Credits charged; zero balance skips non-critical; overage for critical; low-credit inbox item | worker messages.test.ts |
| SMS fallback when WhatsApp undelivered, idempotent | worker messages.test.ts |
| Not-marked reminder only after the configured time, once, teacher + principal inbox | worker messages.test.ts |

- **Measured in the browser (360 px):** mark 2 absentees and save; the toast reads "Saved. 3 parents notified."
- **Out of scope:**
  - Offline marking (FR-ATT-02, M7)
  - Period-wise UI (M8)
  - Parent–teacher chat (FR-COM-04, M7)
  - Credit pack purchase (FR-BIL-06, M7)
