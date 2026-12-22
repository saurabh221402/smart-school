# 002 — M2 Setup and people

- **Goal:** a school can describe itself (classes, subjects, staff, students, parents) in under an hour,
  through a wizard or by importing from Excel, with every role seeing only what it should.
- **Requirement IDs:** FR-ONB-02, FR-ONB-03, FR-ONB-04, FR-ACA-01, FR-ACA-02, FR-STU-01..06,
  FR-STF-01, FR-ADM-04, FR-AUTH-07.
- **Screens:**

  | Screen | What it covers |
  | --- | --- |
  | /setup | The wizard |
  | /academics | Classes, sections, subjects and class teachers |
  | /students, /students/new, /students/[id] | Student list, admission and profile |
  | /staff, /staff/[id] | Staff directory and profile |
  | /imports | Excel import |
  | /invite/[token] | Accepting a staff invitation |
  | Ctrl/Cmd+K | Command palette |

- **API:**

  | Path | Purpose |
  | --- | --- |
  | `/academics/*` | Classes, sections, subjects and assignments |
  | `/students*` | Students, plus `invite-parents` and `missing-data` |
  | `/staff*` | Staff directory |
  | `/search` | Global search |
  | `/imports*` | Excel import |
  | `/invitations/:token` | Staff invitation lookup and acceptance |
  | `/files/:key` | Signed file download |
  | `/settings/onboarding` | Wizard progress |

- **Database:** classes, sections, subjects, class_subjects, teacher_assignments, students,
  guardians, student_guardians, enrolments, student_documents, staff, imports. The migration is
  `setup_and_people`, and RLS is applied automatically.
- **Jobs:** `student.admitted` (consumed by later modules) and `parent.invite` (WhatsApp welcome).
- **Permissions:**
  - `academics.manage`
  - `students.view`, which uses all four scopes:
    - O/B: branch
    - A: assigned sections, with guardian phones masked
    - S: own children
  - `students.manage`
  - `staff.view` / `staff.manage`
  - `payroll.manage`, which is needed to see unmasked bank details

**Acceptance tests** (apps/api/test/people.test.ts, perf.test.ts):

| Criterion | Test |
| --- | --- |
| A section belongs to one class and year; teacher scope A comes from assignments | academics, scope |
| Admission numbers never repeat under concurrent requests | 8 concurrent admits |
| Full Aadhaar never stored; medical notes and bank details encrypted | admission, staff |
| Guardian shared across siblings and branches; one account per mobile | guardians |
| Search under 300 ms for 5,000 students, respecting scope | perf: 16 ms worst case |
| Files private, signed URLs expire in 10 minutes; type checked by content | documents |
| Left students hidden from lists; history kept | leaving |
| Branch-required and hidden fields applied | field config |
| Invitations expire after 7 days and can be resent; accepting signs the person in | staff |
| Import validates per row and cell, imports valid rows only, undo within 24 h | imports |
| 2,000 students imported in under 60 s (exit: demo school in under 5 min) | perf: 4.0 s |

- **Out of scope (later milestones):**
  - Opening fee balances import (M4)
  - The full FR-STU-07 report with Excel export (M7)
  - Student logins (M6, FR-AUTH-08)
  - Year rollover (M7)
