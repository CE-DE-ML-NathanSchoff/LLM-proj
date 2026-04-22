-- AlterTable
ALTER TABLE "Ticket" ADD COLUMN "passwordResetSentAt" DATETIME;
ALTER TABLE "Ticket" ADD COLUMN "passwordResetLastError" TEXT;
