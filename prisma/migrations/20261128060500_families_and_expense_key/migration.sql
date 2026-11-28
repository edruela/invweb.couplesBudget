-- Every expense (imported or manual) now has a category + subcategory key.
DROP INDEX "Expense_budgetYearId_importKey_key";
ALTER TABLE "Expense" RENAME COLUMN "importKey" TO "lineKey";
UPDATE "Expense"
SET "lineKey" = lower(trim("category")) || chr(31) || lower(trim("subcategory"))
WHERE "lineKey" IS NULL;
ALTER TABLE "Expense" ALTER COLUMN "lineKey" SET NOT NULL;
CREATE UNIQUE INDEX "Expense_budgetYearId_lineKey_key" ON "Expense"("budgetYearId", "lineKey");

-- Invites keep only a hash of the token. No invites exist yet, so open ones are dropped.
DELETE FROM "Invite";
DROP INDEX "Invite_token_key";
ALTER TABLE "Invite" DROP COLUMN "token",
ADD COLUMN "acceptedBy" TEXT,
ADD COLUMN "invitedById" TEXT NOT NULL,
ADD COLUMN "tokenHash" TEXT NOT NULL;
CREATE UNIQUE INDEX "Invite_tokenHash_key" ON "Invite"("tokenHash");
