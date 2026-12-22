# 0006 — Access guard and permission additions

**Status:** accepted · 2026-12-23

**Decision.**
- **One guard.** A single `AccessGuard` runs PRD 11.5 steps 2, 4 and 5 in a fixed order:
  authenticate, membership, permission and scope, then entitlement (402 or 403). Routes with no
  declaration are rejected (fail closed), and a test enforces that every route declares its access.
- **Added permissions.** These are not in PRD 6.3 but are implied by the requirements:
  - `leave.student.apply` (parent S): parents apply for student leave (FR-ATT-05).
  - `notices.view` (all roles): everyone reads notices.
  - `staff.view` (owner O; principal, branch_admin and accountant B): the staff directory.
- **Platform admin 2FA is deferred.** FR-PLT-01 says the console requires 2FA, but 2FA ships with
  FR-AUTH-06 in M7. Until then, platform admin accounts must not be used in production. This is
  tracked as a launch blocker. Impersonation ships together with 2FA.
