-- Attempt limit for the family passphrase entered when accepting an invite (docs/encryption.md).
-- AlterTable
ALTER TABLE "Invite" ADD COLUMN     "failedUnlocks" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "unlockLockedUntil" TIMESTAMP(3);
