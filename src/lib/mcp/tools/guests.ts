import { z } from "zod";
import { prisma } from "../../prisma";
import { defineTool, preview, bestaetigtSchema, ToolError, type ToolContext } from "../tool";
import { day, channelGroup } from "../format";
import { wohnungFilter, resolveApartmentId } from "../shared";
import { fetchGuestMessages, sendGuestMessage, lastMessage, GuestMessageError } from "../../guest-messages";
import { findUnansweredChats, MAX_CHATS, markChatDone } from "../../guest-chat-overview";
import { formatMessageTime } from "../../message-seen";
import { logAudit } from "../../audit";

// ─── Gästenachrichten (Smoobu) ────────────────────────────────────────────────
// Lesen: messages:read. Antworten: messages:write, nur mit "bestaetigt": true.
// Nachrichtentexte sind personenbezogen — sie landen nie im Audit-Log
// (sanitizeForAudit ersetzt Freitext; das App-Audit hält nur Länge und Buchung fest).

const buchungId = z.string().min(1).describe("ID der Buchung (aus buchungen_list, anreisen_abreisen oder offene_gaestenachrichten)");

async function loadBooking(ctx: ToolContext, id: string) {
  const b = await prisma.booking.findFirst({
    where: { id, organizationId: ctx.organizationId },
    select: {
      id: true, smoobuId: true, guestName: true, checkIn: true, checkOut: true, channelName: true, status: true,
      apartment: { select: { name: true } },
    },
  });
  if (!b) throw new ToolError(`Buchung ${id} nicht gefunden`);
  if (!b.smoobuId) throw new ToolError("Diese Buchung stammt nicht aus Smoobu — dort gibt es keinen Chat.");
  return b as typeof b & { smoobuId: number };
}

/** Smoobu-Fehler → verständliche Tool-Fehler */
async function smoobu<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof GuestMessageError) throw new ToolError(err.message);
    throw err;
  }
}

const kopf = (b: Awaited<ReturnType<typeof loadBooking>>) => ({
  buchung_id: b.id,
  wohnung: b.apartment.name,
  gast: b.guestName,
  anreise: day(b.checkIn),
  abreise: day(b.checkOut),
  kanal: channelGroup(b.channelName),
});

// ─── gaeste_nachrichten ───────────────────────────────────────────────────────

export const gaesteNachrichten = defineTool({
  name: "gaeste_nachrichten",
  title: "Gästechat lesen",
  description:
    "Liest den Chat mit dem Gast einer Buchung aus Smoobu (Airbnb, Booking.com und Direktbuchungen laufen dort zusammen). " +
    "Für „Was hat der Gast geschrieben?“ und bevor eine Antwort formuliert wird. wartet_auf_antwort = letzte Nachricht kam vom Gast.",
  scope: "messages:read",
  input: {
    buchung_id: buchungId,
    letzte: z.number().int().min(1).max(50).optional().describe("Nur die letzten N Nachrichten (Vorgabe 20)"),
  },
  async handler(args, ctx) {
    const b = await loadBooking(ctx, args.buchung_id);
    const { messages, complete } = await smoobu(() => fetchGuestMessages(b.smoobuId));
    const last = lastMessage(messages);
    const n = args.letzte ?? 20;
    return {
      ...kopf(b),
      anzahl: messages.length,
      vollstaendig: complete,
      wartet_auf_antwort: last?.von === "gast",
      nachrichten: messages.slice(-n),
    };
  },
});

// ─── offene_gaestenachrichten ─────────────────────────────────────────────────

export const offeneGaestenachrichten = defineTool({
  name: "offene_gaestenachrichten",
  title: "Unbeantwortete Gästenachrichten",
  description:
    "Prüft die Chats ALLER aktuellen und kommenden Buchungen (Abreise ab heute, egal wie weit die Anreise weg ist) und " +
    "listet die, bei denen die letzte Nachricht vom Gast kommt — also eine Antwort fehlt. Für „Muss ich jemandem antworten?“. " +
    "Fragt Smoobu je Buchung ab (höchstens 150 Buchungen).",
  scope: "messages:read",
  input: {
    tage: z.number().int().min(1).max(400).optional().describe("Nur Anreisen bis so viele Tage ab heute (Vorgabe: alle aktuellen und kommenden Buchungen)"),
    wohnung: wohnungFilter,
  },
  async handler(args, ctx) {
    const apartmentId = await resolveApartmentId(ctx.organizationId, args.wohnung);
    const r = await findUnansweredChats({ organizationId: ctx.organizationId, days: args.tage ?? null, apartmentId });
    return {
      geprueft: r.checked,
      ...(r.truncated ? { hinweis: `Mehr als ${MAX_CHATS} Buchungen im Zeitraum — nur die ersten ${MAX_CHATS} geprüft. Zeitraum verkürzen.` } : {}),
      unbeantwortet: r.open.length,
      buchungen: r.open.map((o) => ({ ...kopf(o.booking as Awaited<ReturnType<typeof loadBooking>>), nachricht_id: o.last.id, eingegangen: formatMessageTime(o.last.time), letzte_nachricht: o.last.text.slice(0, 500), betreff: o.last.betreff })),
      ...(r.errors.length ? { fehler: r.errors.map((e) => ({ buchung_id: e.booking.id, gast: e.booking.guestName, fehler: e.error })) } : {}),
      hinweis_portale: "Antworten, die direkt in der Airbnb- oder Booking-App geschrieben wurden, sieht Smoobu nicht — solche Chats erscheinen trotzdem als offen.",
    };
  },
});

// ─── gast_antworten ───────────────────────────────────────────────────────────

export const gastAntworten = defineTool({
  name: "gast_antworten",
  title: "Gast antworten",
  description:
    "Schickt dem Gast einer Buchung eine Nachricht über Smoobu (landet im Chat des Portals bzw. per E-Mail). " +
    "Erst OHNE bestaetigt aufrufen und Mathias den genauen Text zeigen; erst nach seiner ausdrücklichen Zustimmung mit bestaetigt: true senden. " +
    "Gesendet ist gesendet — es gibt kein Zurückholen.",
  scope: "messages:write",
  write: true,
  input: {
    buchung_id: buchungId,
    text: z.string().trim().min(1).max(5000).describe("Nachrichtentext (reiner Text; Zeilenumbrüche erlaubt)"),
    betreff: z.string().trim().max(200).optional().describe("Betreff (optional; Portale zeigen ihn meist nicht)"),
    bestaetigt: bestaetigtSchema,
  },
  async handler(args, ctx) {
    const b = await loadBooking(ctx, args.buchung_id);
    if (b.status !== "confirmed") throw new ToolError("Die Buchung ist storniert — keine Nachricht über die Schnittstelle.");

    if (!args.bestaetigt) {
      return preview(`Nachricht an ${b.guestName} (${b.apartment.name}, Anreise ${day(b.checkIn)}, ${channelGroup(b.channelName)}) senden.`, {
        ...kopf(b),
        betreff: args.betreff ?? null,
        text: args.text,
      });
    }

    await smoobu(() => sendGuestMessage(b.smoobuId, args.text, args.betreff));
    await logAudit({
      organizationId: ctx.organizationId,
      action: "guest.message.sent",
      entityType: "Booking",
      entityId: b.id,
      details: { via: `mcp:${ctx.tokenName}`, zeichen: args.text.length },
    });
    return { ausgefuehrt: true, gesendet: true, ...kopf(b) };
  },
});

// ─── gaestechat_erledigt ──────────────────────────────────────────────────────
// Entscheidung Mathias 31.10.2026: Chats ohne Antwortbedarf (nur eine Info des Gastes) als erledigt markieren.

export const gaestechatErledigt = defineTool({
  name: "gaestechat_erledigt",
  title: "Gästechat als erledigt markieren",
  description:
    "Markiert einen unbeantworteten Gästechat als erledigt („keine Antwort nötig“), z. B. wenn der Gast nur eine Info geschickt hat. " +
    "nachricht_id aus offene_gaestenachrichten. Schreibt der Gast danach erneut, gilt der Chat wieder als offen. Sendet nichts an den Gast. " +
    "Erst ohne bestaetigt (Vorschau), dann mit bestaetigt: true.",
  scope: "messages:write",
  write: true,
  input: {
    buchung_id: buchungId,
    nachricht_id: z.string().trim().min(1).max(100).describe("ID der letzten Gastnachricht (aus offene_gaestenachrichten)"),
    bestaetigt: bestaetigtSchema,
  },
  async handler(args, ctx) {
    const b = await loadBooking(ctx, args.buchung_id);
    if (!args.bestaetigt) return preview(`Chat mit ${b.guestName} als erledigt markieren (keine Antwort nötig). An den Gast geht nichts.`);
    await markChatDone({ organizationId: ctx.organizationId, bookingId: b.id, messageId: args.nachricht_id, actor: { via: `mcp:${ctx.tokenName}` } });
    return { ausgefuehrt: true, buchung_id: b.id, gast: b.guestName };
  },
});
