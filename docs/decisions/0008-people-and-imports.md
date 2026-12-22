# 0008 — People, documents and imports (M2)

**Status:** accepted · 2026-12-23

**Guardians.**
- There is one `guardians` row per person per organization, unique on (organization, mobile), and it
  links to the global `users` account. The same person in another organization has another row
  linked to the same user.
- Siblings share the row. Every linked guardian gets a `parent` membership in the student's branch.
  The account stays `invited` until the first OTP login.

**Scope filters.** `ScopeService` turns permission scopes into data filters:
- O and B: the allowed branches.
- A: active enrolments in sections from `teacher_assignments`.
- S: linked guardian (parents) or own user (students).

Out-of-scope ids return 404. Teachers see guardian phones masked.

**Search.** Search uses a denormalised, lower-cased `search_text` column (name, admission number,
guardian mobile digits) plus a roll-number match, filtered by branch index. It measured 16 ms
worst-case on 5,000 students. A trigram index is the upgrade path if a single branch grows much larger.

**Files.**
- The type comes from magic bytes (PDF, JPEG or PNG only), with a 10 MB limit.
- Files are stored privately and served only through 10-minute HMAC-signed URLs.
- In local storage they are marked `clean`. Production object storage must plug in a virus scanner
  before files are served (`scan_status` gates serving).

**Encryption.** Bank details and medical notes use AES-256-GCM field encryption with a versioned
format (`v1:`). The key is derived from `FIELD_ENCRYPTION_KEY`. The audit log records only that bank
details changed and the last 4 digits.

**Imports.**
- Upload validates every row and cell and stores the valid rows. Confirm imports them in one
  transaction, set-based: 2,000 students with guardians took 4 s.
- Undo within 24 hours deletes the students, guardians, links, enrolments, staff and memberships that
  the import created. It does not delete global user accounts, because they may belong to other schools.
- Opening fee balances import arrives with Fees (M4).

**Invitations.** Invitation links are random 24-byte tokens, stored hashed, valid for 7 days. A new
invitation revokes the previous one. Accepting an invitation sets the password and signs the person in.
