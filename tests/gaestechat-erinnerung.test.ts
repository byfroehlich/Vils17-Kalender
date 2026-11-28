import { describe, it, expect, beforeEach, vi } from "vitest";

// Erinnerung „Gästechats warten auf Antwort“ + Prüfung aller kommenden Buchungen (Mathias 28.11.2026)
const pushes = vi.hoisted(() => [] as { title: string; body: string }[]);
vi.mock("@/lib/push", () => ({
  sendPushToRole: vi.fn(async (_o: string, _r: string[], p: { title: string; body: string }) => { pushes.push(p); }),
  sendPushToUsers: vi.fn(async () => ({})),
}));
vi.mock("@/lib/guest-messages", async (orig) => {
  const actual = await orig<typeof import("@/lib/guest-messages")>();
  return { ...actual, fetchGuestMessages: vi.fn() };
});

import { prisma } from "@/lib/prisma";
import { fetchGuestMessages } from "@/lib/guest-messages";
import { findUnansweredChats } from "@/lib/guest-chat-overview";
import { maybeSendChatReminder } from "@/lib/guest-chat-reminder";
import { resetDb, seedWorld } from "./fixtures";

let world: Awaited<ReturnType<typeof seedWorld>>;
const NOON = new Date("2026-11-28T11:00:00Z"); // 12:00 Wien
const msg = (id: string, von: "gast" | "gastgeber") => ({ id, von, text: "x", betreff: null, zeit: null });

beforeEach(async () => {
  await resetDb();
  world = await seedWorld();
  pushes.length = 0;
  process.env.SMOOBU_API_KEY = "test";
  // eine Buchung weit in der Zukunft (Mai) – früher außerhalb des 30-Tage-Fensters
  const far = new Date(); far.setUTCDate(far.getUTCDate() + 170); far.setUTCHours(0, 0, 0, 0);
  const out = new Date(far); out.setUTCDate(out.getUTCDate() + 2);
  await prisma.booking.create({
    data: { organizationId: world.org.id, apartmentId: world.penthouse.id, smoobuId: 9001, guestName: "Michèle Test",
      checkIn: far, checkOut: out, guestCount: 2, status: "confirmed", channelName: "Airbnb" },
  });
  vi.mocked(fetchGuestMessages).mockReset();
  vi.mocked(fetchGuestMessages).mockImplementation(async (smoobuId: number) =>
    ({ messages: smoobuId === 9001 ? [msg("1", "gastgeber"), msg("2", "gast")] : [msg("3", "gastgeber")], complete: true }));
});

describe("offene Gästechats", () => {
  it("findet auch Buchungen, deren Anreise Monate entfernt ist", async () => {
    const r = await findUnansweredChats({ organizationId: world.org.id });
    expect(r.open.map((o) => o.booking.smoobuId)).toContain(9001);
  });

  it("erinnert einmal, wiederholt gleiche Lage erst nach 24 h, meldet neue Nachricht sofort", async () => {
    // Zeit unbekannt (erster Abruf) gilt als alt → Erinnerung
    expect((await maybeSendChatReminder(world.org.id, NOON)).sent).toBe(true);
    expect(pushes[0]!.title).toBe("💬 Gästechat wartet auf Antwort");
    expect(pushes[0]!.body).toContain("Penthouse");
    expect(pushes[0]!.body).not.toContain("Michèle");
    // 2 h später: gleiche Lage → nichts
    expect((await maybeSendChatReminder(world.org.id, new Date(NOON.getTime() + 2 * 3_600_000))).sent).toBe(false);
    // 30 Min später: gedrosselt
    await prisma.organization.update({ where: { id: world.org.id }, data: { chatCheckAt: new Date(NOON.getTime() + 2 * 3_600_000) } });
    expect((await maybeSendChatReminder(world.org.id, new Date(NOON.getTime() + 2.5 * 3_600_000))).sent).toBe(false);
    // nach 24 h erneut
    expect((await maybeSendChatReminder(world.org.id, new Date(NOON.getTime() + 25 * 3_600_000))).sent).toBe(true);
    expect(pushes).toHaveLength(2);
  });

  it("nachts nichts, ohne offene Chats nichts", async () => {
    expect((await maybeSendChatReminder(world.org.id, new Date("2026-11-28T22:00:00Z"))).sent).toBe(false);
    vi.mocked(fetchGuestMessages).mockImplementation(async () => ({ messages: [msg("5", "gastgeber")], complete: true }));
    expect((await maybeSendChatReminder(world.org.id, NOON)).sent).toBe(false);
    expect(pushes).toHaveLength(0);
  });
});
