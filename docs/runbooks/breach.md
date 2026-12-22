# Runbook — personal data breach (FR-AUD-03, DPDP Rules 2025)

1. **Contain (first hour).**
   - Revoke the exposed credentials or keys.
   - Rotate `JWT_ACCESS_SECRET`. This invalidates all access tokens.
   - Revoke the refresh tokens of affected users. Use `logout-all`, or update `refresh_tokens` set `revoked_at`.
2. **Scope.** Use `audit_logs` (actor, ip, correlation_id, entity) and the request logs to find:
   - which organizations were affected
   - which users and data categories were affected
   - the time window
3. **Notify the schools.** We are the processor and each school is the data fiduciary. Notify the
   affected schools without delay, with the facts known so far.
4. **Support notification to the Data Protection Board.** The fiduciary must notify the Board, and
   the detailed report is due within 72 hours. Provide:
   - the nature and extent of the breach
   - its likely impact
   - the mitigation taken
5. **Notify individuals** through the school, in English and Hindi.
6. **Postmortem** within 7 days. Then run a quarterly drill using this runbook.
