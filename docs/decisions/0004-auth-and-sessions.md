# 0004 — Authentication and sessions

**Status:** accepted · 2026-12-23

**Decision.**
- **Access token:** a 15-minute HS256 JWT (jose), held only in memory in the browser.
- **Refresh token:** 32 random bytes in an httpOnly, SameSite=Lax cookie scoped to `/api/v1/auth`.
  Only its SHA-256 hash is stored. It rotates on every use, and reusing an old token revokes the
  whole family. It lasts 30 days, or 90 days for users who only have parent or student memberships.
- **Same-origin API:** the web app proxies `/api/*` through Next.js rewrites. The cookie is
  first-party and CORS is not involved.
- **OTP:** six digits, stored as an HMAC-SHA256 hash with a server pepper. Each code allows 3
  attempts, and each number gets 5 sends per hour. Attempt counts are committed before the error is
  thrown. Unknown numbers get the same response as known ones, so accounts cannot be enumerated.
- **Passwords:** Argon2id with OWASP parameters and a common-password check. A user that does not
  exist still triggers a dummy verify, so response timing does not reveal whether an account exists.
- **Active membership:** sent on every tenant request in `X-Membership-Id`. Org-wide memberships
  pick a branch with `X-Branch-Id`, which is validated against the allowed branches.
