-- FR-AUTH-08: student accounts created by the school without a mobile number.
ALTER TABLE "users" ADD COLUMN "username" TEXT;
CREATE UNIQUE INDEX "users_username_key" ON "users"("username");
