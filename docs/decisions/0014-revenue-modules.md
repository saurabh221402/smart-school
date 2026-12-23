# 0014 — Revenue modules (M8)

**Status:** accepted · 2026-12-23

| Topic | Decision |
| --- | --- |
| Add-on reach | Add-ons are switched on per branch (`branch_modules.source = addon`). Organization-wide memberships (parents, owners on "All branches") are entitled when any allowed branch has the add-on; endpoints then check the record's own branch (e.g. the child's branch for the bus view). |
| Transport fees | A distance slab *is* a branch-wide fee structure (no class). Mapping a student picks the smallest slab covering the farther of pickup and drop stops and assigns it through the normal fee engine (`FeesSetupService.assign`), so invoices, concessions, receipts and reminders need nothing new. Changing slab mid-year never rewrites existing invoices; the response flags it for the accountant. |
| Stops | Edits match stops by position so student mappings keep their stop ids; a stop that is in use cannot be removed. |
| Live tracking | No paid map SDK. The attendant's phone sends GPS points (batched every 20 s, buffered offline) only between trip start and end; the API refuses points outside that window and the worker closes trips left running after 4 hours. Parents get an ETA (straight line × 1.3 at GPS speed, 20 km/h when unknown) and a Google Maps link. History older than 30 days is deleted every 30 minutes. |
| Alerts | "Bus is 10 minutes away" goes once per stop per trip (`trips.alerted_stop_ids`), skipping children marked absent. Boarding and drop alerts go once per child per trip. App notifications always; WhatsApp only when the school turns on `transport.whatsappAlerts` (it costs credits). |
| Boarding offline | Marks are queued on the phone with the time they happened; the server keeps the newest mark per (trip, child, kind), and a newer boarded/absent mark clears the opposite one. Marks synced after the trip ended are accepted. |
| Who operates | New permission `transport.operate` (principal, branch admin, staff at branch scope): attendants are ordinary staff members. |
| Payroll rules | Components are data per branch (fixed, % of basic, % of gross, with optional cap and gross ceiling) so PF/ESI/PT/TDS/loan rules change without code; the standard template is an [ASSUMPTION] that schools edit. Leave without pay = absent days + half days + days on approved unpaid leave; unmarked days count as present. LWP is deducted pro rata from gross; statutory percentages use earned pay. |
| Payroll lock | A run is draft until locked; a reviewer's LOP edit survives recomputation unless attendance changed. Locking numbers payslips `PS/<branch>/<month>/<n>` and notifies staff in the app; afterwards nothing in the run can change (API refuses edits, recompute, delete). Corrections are `pay_adjustments` on a later month (arrears or recovery). |
| Payslip access | Only the person (after lock) and payroll managers of that branch; everyone else gets 404 even with `payslips.view`. Bank details are decrypted only to write the transfer file, which is audited. The file is a generic NEFT bulk CSV; per-bank layouts can be added. |
