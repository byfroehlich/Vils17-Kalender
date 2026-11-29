-- Erinnerung „Gästechats warten auf Antwort“ (Mathias 28.11.2026)
-- Korrigiert 29.11.2026: Tabelle heißt "organizations" (@@map), nicht "Organization" — die erste Fassung scheiterte (P3009).
ALTER TABLE "organizations" ADD COLUMN IF NOT EXISTS "chatReminderKey" TEXT;
ALTER TABLE "organizations" ADD COLUMN IF NOT EXISTS "chatReminderSentAt" TIMESTAMP(3);
ALTER TABLE "organizations" ADD COLUMN IF NOT EXISTS "chatCheckAt" TIMESTAMP(3);
