import { prisma } from "./prisma";
import { findUnansweredChats } from "./guest-chat-overview";
import { sendPushToRole } from "./push";

// Erinnerung „Gästechats warten auf Antwort“ (Mathias 28.11.2026: „Uns entgehen zu viele Nachrichten.“).
// Ergänzt die Sofort-Meldung per Webhook (guest-message-webhook.ts): Was nach WAIT_HOURS noch offen ist,
// wird gemeldet – auch Chats von Buchungen, deren Anreise Monate entfernt ist.
//  - geprüft höchstens alle CHECK_MINUTES (je Buchung eine Smoobu-Abfrage), nur 7–21 Uhr Wien
//  - gleiche offene Nachrichten → erst nach REPEAT_HOURS erneut erinnern; neue offene Nachricht → sofort
//  - nichts mehr offen → Fingerabdruck gelöscht
//  - ohne Gastnamen und Text, nur Wohnung und Anreisetag

export const WAIT_HOURS = 2;
export const CHECK_MINUTES = 60;
export const REPEAT_HOURS = 24;
const FROM_HOUR = 7;
const UNTIL_HOUR = 21;

const viennaHour = (d: Date) =>
  Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Vienna", hour: "2-digit", hour12: false }).format(d));
const shortApt = (name: string) => name.split(/\s+No\.|\s+-\s+/)[0]!.trim() || name;
const shortDate = (d: Date) => d.toLocaleDateString("de-AT", { day: "2-digit", month: "2-digit", timeZone: "UTC" });

export async function maybeSendChatReminder(organizationId: string, now = new Date()): Promise<{ sent: boolean; open?: number }> {
  if (!process.env.SMOOBU_API_KEY) return { sent: false }; // ohne Smoobu-Zugang (z. B. Tests) nichts prüfen
  const hour = viennaHour(now);
  if (hour < FROM_HOUR || hour >= UNTIL_HOUR) return { sent: false };

  // Drosseln (atomar, damit parallele Läufe nicht doppelt prüfen)
  const claimed = await prisma.organization.updateMany({
    where: { id: organizationId, OR: [{ chatCheckAt: null }, { chatCheckAt: { lt: new Date(now.getTime() - CHECK_MINUTES * 60_000) } }] },
    data: { chatCheckAt: now },
  });
  if (claimed.count === 0) return { sent: false };

  const r = await findUnansweredChats({ organizationId });
  const due = r.open.filter((c) => !c.last.time?.at || now.getTime() - c.last.time.at.getTime() >= WAIT_HOURS * 3_600_000);

  if (due.length === 0) {
    await prisma.organization.updateMany({ where: { id: organizationId, chatReminderKey: { not: null } }, data: { chatReminderKey: null } });
    return { sent: false, open: 0 };
  }

  const key = due.map((c) => c.last.id).sort().join(",");
  const org = await prisma.organization.findUnique({ where: { id: organizationId }, select: { chatReminderKey: true, chatReminderSentAt: true } });
  const repeatDue = !org?.chatReminderSentAt || now.getTime() - org.chatReminderSentAt.getTime() >= REPEAT_HOURS * 3_600_000;
  if (org?.chatReminderKey === key && !repeatDue) return { sent: false, open: due.length };

  const list = due.slice(0, 4).map((c) => `${shortApt(c.booking.apartment.name)} Anreise ${shortDate(c.booking.checkIn)}`).join(", ");
  await sendPushToRole(organizationId, ["ADMIN", "MANAGER"], {
    title: due.length === 1 ? "💬 Gästechat wartet auf Antwort" : `💬 ${due.length} Gästechats warten auf Antwort`,
    body: `${list}${due.length > 4 ? " …" : ""}`,
    url: "/messages",
  });
  await prisma.organization.update({ where: { id: organizationId }, data: { chatReminderKey: key, chatReminderSentAt: now } });
  return { sent: true, open: due.length };
}
