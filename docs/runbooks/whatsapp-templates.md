# WhatsApp and SMS templates

Messages are rendered from `packages/i18n/messages/{en,hi}.json` → `messages.*`. Real providers
send **pre-approved templates**, so each key must be registered once per language.

## WhatsApp (Meta Cloud API)

1. WhatsApp Manager → Message templates → Create. Name: `ss_<key>` (prefix from
   `WHATSAPP_TEMPLATE_PREFIX`). Languages: English (`en`) and Hindi (`hi`).
2. Category: **Utility** for everything except `otp` (**Authentication**, with a copy-code button).
3. Parameter type: **Named**. Use the placeholder names from en.json exactly, e.g.
   `absence_alert`: `{{student}} is marked absent today ({{date}}) at {{school}}. …`
4. The worker sends only the placeholders found in the English text, in order, as named parameters.
5. Webhook: App → WhatsApp → Configuration → Callback URL
   `https://app.<domain>/api/v1/webhooks/whatsapp`, verify token = `WHATSAPP_VERIFY_TOKEN`,
   subscribe to `messages`. Delivery receipts mark messages delivered; anything still `sent` after
   10 minutes, or `failed`, gets the SMS fallback.

| Key | Category | Placeholders |
| --- | --- | --- |
| otp | Authentication | code |
| absence_alert | Utility | student, date, school |
| absence_correction | Utility | student, date, school |
| attendance_not_marked | Utility | name, section |
| leave_approved / leave_rejected | Utility | student, from, to, comment |
| notice / emergency | Utility | school, title, body |
| staff_invite | Utility | name, school, link |
| parent_welcome | Utility | name, school, link |
| low_credits | Utility | school, balance |
| payment_receipt | Utility | amount, student, school, receipt, link |
| fee_reminder | Utility | school, amount, student, due, link |
| enquiry_ack | Utility | name, school, child, cls |
| results_published | Utility | school, term, student, link |
| exam_schedule | Utility | school, exam, cls, link |
| homework_digest | Utility | school, student, count, link |
| substitute_assigned | Utility | name, section, period, date |
| staff_leave_decision | Utility | name, from, to, status, comment |
| trial_reminder | Utility | school, days, link |
| subscription_invoice | Utility | school, number, amount, link |
| breach_notice | Utility | school, summary |
| chat_message | Utility | from, student, link |
| ticket_update | Utility | school, number, status, link |
| ticket_escalated | Utility | school, number, subject |
| certificate_ready | Utility | school, type, student, link |
| daily_digest | Utility | school, date, collected, attendance, absent, pending, link |
| bus_near | Utility | school, route, minutes, stop |
| bus_boarded | Utility | school, student, route, time |
| bus_dropped | Utility | school, student, stop, time |
| payslip_ready | Utility | school, month, amount, link |
| library_overdue | Utility | school, title, student, due, link |
| application_received | Utility | school, number, child, link |
| admission_campaign | Marketing | school, message, link (approve with the STOP line; sent only to opted-in contacts) |

## SMS (DLT, MSG91)

1. Register the header (sender id, 6 letters) and each template on your operator's DLT portal,
   replacing every `{placeholder}` with `{#var#}`.
2. Put the DLT template ids in `SMS_DLT_TEMPLATES` as JSON, e.g.
   `{"otp":"1107…","absence_alert":"1107…"}`. A message whose key has no DLT id is marked failed
   (`no_dlt_template`) rather than sent as unregistered text, which operators would block.
3. Keep en.json/hi.json text identical to the registered DLT text; changing a message means
   re-registering it.
