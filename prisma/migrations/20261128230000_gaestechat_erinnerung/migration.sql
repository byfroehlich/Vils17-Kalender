-- Erinnerung „Gästechats warten auf Antwort“ (Mathias 28.11.2026)
ALTER TABLE "Organization" ADD COLUMN "chatReminderKey" TEXT;
ALTER TABLE "Organization" ADD COLUMN "chatReminderSentAt" TIMESTAMP(3);
ALTER TABLE "Organization" ADD COLUMN "chatCheckAt" TIMESTAMP(3);
