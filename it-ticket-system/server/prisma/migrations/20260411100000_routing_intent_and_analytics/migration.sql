-- AlterTable
ALTER TABLE "Ticket" ADD COLUMN "routingIntent" TEXT;

-- CreateTable
CREATE TABLE "AnalyticsEvent" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "eventType" TEXT NOT NULL,
    "ticketId" INTEGER,
    "payload" TEXT
);
