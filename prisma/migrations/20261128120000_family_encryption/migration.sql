-- Family encryption (docs/encryption.md). Pre-release: existing data is dropped, not migrated.
TRUNCATE "Family", "User", "VerificationToken" CASCADE;
-- CreateEnum
CREATE TYPE "FamilyKeyWrapKind" AS ENUM ('recovery', 'passkey');

-- DropIndex
DROP INDEX "User_email_key";

-- AlterTable
ALTER TABLE "Allocation" DROP COLUMN "splitPercentA",
ADD COLUMN     "splitPercentAEnc" TEXT;

-- AlterTable
ALTER TABLE "Commitment" DROP COLUMN "regularMonthly",
DROP COLUMN "specialAnnual",
ADD COLUMN     "regularMonthlyEnc" TEXT NOT NULL,
ADD COLUMN     "specialAnnualEnc" TEXT NOT NULL;

-- AlterTable
ALTER TABLE "Expense" DROP COLUMN "amount",
DROP COLUMN "category",
DROP COLUMN "previousAmount",
DROP COLUMN "removedReason",
DROP COLUMN "subcategory",
ADD COLUMN     "amountEnc" TEXT NOT NULL,
ADD COLUMN     "categoryEnc" TEXT NOT NULL,
ADD COLUMN     "previousAmountEnc" TEXT,
ADD COLUMN     "removedReasonEnc" TEXT,
ADD COLUMN     "subcategoryEnc" TEXT NOT NULL;

-- AlterTable
ALTER TABLE "Family" DROP COLUMN "name",
ADD COLUMN     "nameEnc" TEXT NOT NULL;

-- AlterTable
ALTER TABLE "ImportBatch" DROP COLUMN "fileName",
ADD COLUMN     "fileNameEnc" TEXT NOT NULL;

-- AlterTable
ALTER TABLE "Invite" DROP COLUMN "email",
ADD COLUMN     "emailEnc" TEXT NOT NULL,
ADD COLUMN     "emailHash" TEXT NOT NULL;

-- AlterTable
ALTER TABLE "Membership" ADD COLUMN     "failedUnlocks" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "unlockLockedUntil" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "ReviewEvent" DROP COLUMN "after",
DROP COLUMN "before",
ADD COLUMN     "afterEnc" TEXT,
ADD COLUMN     "beforeEnc" TEXT;

-- AlterTable
ALTER TABLE "Session" ADD COLUMN     "unlockFamilyId" TEXT,
ADD COLUMN     "unlockWrapped" TEXT;

-- AlterTable
ALTER TABLE "User" DROP COLUMN "email",
DROP COLUMN "name",
ADD COLUMN     "emailEnc" TEXT NOT NULL,
ADD COLUMN     "emailHash" TEXT NOT NULL,
ADD COLUMN     "nameEnc" TEXT;

-- CreateTable
CREATE TABLE "FamilyKeyWrap" (
    "id" TEXT NOT NULL,
    "familyId" TEXT NOT NULL,
    "kind" "FamilyKeyWrapKind" NOT NULL,
    "userId" TEXT,
    "credentialId" TEXT,
    "wrapped" JSONB NOT NULL,
    "kdf" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FamilyKeyWrap_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AppKey" (
    "id" TEXT NOT NULL,
    "wrapped" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AppKey_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Passkey" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "credentialId" TEXT NOT NULL,
    "publicKey" BYTEA NOT NULL,
    "counter" BIGINT NOT NULL DEFAULT 0,
    "transports" TEXT[],
    "deviceType" TEXT NOT NULL,
    "backedUp" BOOLEAN NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastUsedAt" TIMESTAMP(3),

    CONSTRAINT "Passkey_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "FamilyKeyWrap_credentialId_key" ON "FamilyKeyWrap"("credentialId");

-- CreateIndex
CREATE INDEX "FamilyKeyWrap_familyId_idx" ON "FamilyKeyWrap"("familyId");

-- CreateIndex
CREATE UNIQUE INDEX "Passkey_credentialId_key" ON "Passkey"("credentialId");

-- CreateIndex
CREATE INDEX "Passkey_userId_idx" ON "Passkey"("userId");

-- CreateIndex
CREATE INDEX "Invite_emailHash_idx" ON "Invite"("emailHash");

-- CreateIndex
CREATE UNIQUE INDEX "User_emailHash_key" ON "User"("emailHash");

-- AddForeignKey
ALTER TABLE "FamilyKeyWrap" ADD CONSTRAINT "FamilyKeyWrap_familyId_fkey" FOREIGN KEY ("familyId") REFERENCES "Family"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Passkey" ADD CONSTRAINT "Passkey_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

