-- Continue invoice numbering from invoices issued before the counter existed.
INSERT INTO "platform_counters" ("key", "value")
SELECT 'platform_invoice:' || split_part("number", '/', 2), max(split_part("number", '/', 3)::int)
FROM "platform_invoices"
GROUP BY split_part("number", '/', 2)
ON CONFLICT ("key") DO UPDATE SET "value" = GREATEST("platform_counters"."value", EXCLUDED."value");
