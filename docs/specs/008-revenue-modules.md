# 008 — Revenue modules (M8)

Requirements: FR-TRN-01..03 (this part). Payroll, library, admissions CRM and the rest of M8 follow in later sections.
Decisions: [ADR 0014](../decisions/0014-revenue-modules.md).

## Transport (FR-TRN-01..03)

**Data.** `vehicles`, `transport_routes` + ordered `route_stops` (times, optional coordinates, km from school),
`transport_fee_slabs` (→ `fee_structures`), `student_transport` (one per student per year), `trips` (route × day ×
pickup/drop), `trip_locations` (30 days), `boarding_events` (unique per trip, child, kind).

**API** (`/api/v1/transport`, module `transport`):

| Route | Permission | Notes |
| --- | --- | --- |
| `GET/POST /vehicles`, `PUT/DELETE /vehicles/:id` | transport.manage | registration unique per branch |
| `GET/POST /routes`, `PUT/DELETE /routes/:id`, `GET /routes/:id/students` | transport.manage | capacity warning near 90% and over 100% |
| `GET/POST /slabs` | transport.manage | creates the fee structure |
| `PUT/DELETE /students/:id` | transport.manage | assigns the slab fee unless `assignFee: false` |
| `GET /students/:id` | transport.track (S) | parent view: stops, contacts, live ETA, today's marks |
| `GET /live` | transport.track (B) | today's trips with counts and map link |
| `GET /today`, `POST /trips`, `GET /trips/:id`, `POST /trips/:id/end` | transport.operate | starting twice resumes; an ended trip cannot restart |
| `POST /trips/:id/locations` | transport.operate | 409 `trip_ended` outside the trip |
| `POST /trips/:id/boarding` | transport.operate | last write wins by event time; `{ applied, stale }` |

**Web.** `/transport` (routes, buses, fee slabs, today), `/bus` and `/bus/[id]` (attendant: start trip, GPS with
screen wake lock, on/off/absent marks that work offline), bus card on the student page for families.

**Worker.** `transport-housekeeping` every 30 minutes: close trips older than 4 hours, delete location history older than 30 days.

**Tests.** `apps/api/test/transport.test.ts` (FR-TRN-01..03), `apps/worker/src/transport.test.ts`, `packages/contracts/src/transport.test.ts`.
