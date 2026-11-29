import { z } from "zod";
import { smoobuRequest } from "./smoobu-auth";

// ─── Gästenachrichten über Smoobu ─────────────────────────────────────────────
// Smoobu führt die Chats von Airbnb und Booking.com in seinem Posteingang
// zusammen. Lesen und Antworten laufen über die Buchungs-ID bei Smoobu.
// Doku: https://docs.smoobu.com/ → Messages
//   GET  /api/reservations/{id}/messages?page=&onlyRelatedToGuest=
//   POST /api/reservations/{id}/messages/send-message-to-guest {subject?, messageBody}
// Gesendet wird nur über die MCP-Schnittstelle nach Mathias' Bestätigung.

const SMOOBU_API_BASE = "https://login.smoobu.com/api";

export class GuestMessageError extends Error {
  constructor(message: string, public status?: number) {
    super(message);
  }
}

// Nachgiebig: Die Doku nennt das HTML-Feld einmal htmlMessage, einmal messageHtml.
const messageSchema = z
  .object({
    id: z.union([z.number(), z.string()]),
    subject: z.string().nullable().optional(),
    message: z.string().nullable().optional(),
    htmlMessage: z.string().nullable().optional(),
    messageHtml: z.string().nullable().optional(),
    type: z.union([z.number(), z.string()]),
  })
  .passthrough();

const pageSchema = z
  .object({
    page_count: z.number().optional(),
    page: z.number().optional(),
    total_items: z.number().optional(),
    messages: z.array(messageSchema).default([]),
  })
  .passthrough();

export interface GuestMessage {
  id: string;
  /** "gast" = vom Gast eingegangen, "gastgeber" = von uns gesendet */
  von: "gast" | "gastgeber";
  betreff: string | null;
  text: string;
  /** Zeitpunkt laut Smoobu (ISO), falls die Antwort einen liefert — die öffentliche Doku nennt keinen */
  zeit: string | null;
}

const TIME_FIELDS = ["createdAt", "created_at", "sentAt", "sent_at", "date", "created", "timestamp"] as const;
/**
 * Smoobu liefert Zeitpunkte ohne Zeitzone („2026-11-29 15:17:02“) in Wiener Ortszeit. Ohne Angabe würde der Server
 * (UTC) sie als UTC lesen – die Anzeige lag dann eine Stunde (Sommer: zwei) in der Zukunft (Fehler 29.11.2026).
 */
export function viennaWallTime(v: string): Date {
  const iso = v.trim().replace(" ", "T");
  if (/(Z|[+-]\d{2}:?\d{2})$/.test(iso)) return new Date(iso);
  const alsUtc = new Date(iso + "Z");
  if (Number.isNaN(alsUtc.getTime())) return alsUtc;
  // Versatz Wien zu UTC an diesem Zeitpunkt bestimmen (zweimal, damit die Sommerzeit-Grenze stimmt)
  let t = alsUtc.getTime();
  for (let i = 0; i < 2; i++) {
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "Europe/Vienna", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(new Date(t)).map((x) => [x.type, x.value]));
    const wand = Date.UTC(+p.year!, +p.month! - 1, +p.day!, +p.hour!, +p.minute!, +p.second!);
    t += alsUtc.getTime() - wand;
  }
  return new Date(t);
}

function messageTime(m: Record<string, unknown>): string | null {
  for (const f of TIME_FIELDS) {
    const v = m[f];
    if (typeof v !== "string" && typeof v !== "number") continue;
    const d = typeof v === "number" ? new Date(v < 1e12 ? v * 1000 : v) : viennaWallTime(v);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }
  return null;
}

/** HTML grob zu Text, falls Smoobu keinen Klartext liefert */
function stripHtml(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function normalize(m: z.infer<typeof messageSchema>): GuestMessage {
  const html = m.htmlMessage ?? m.messageHtml ?? "";
  const text = (m.message ?? "").trim() || stripHtml(html);
  return {
    id: String(m.id),
    von: Number(m.type) === 1 ? "gast" : "gastgeber",
    betreff: m.subject?.trim() || null,
    text,
    zeit: messageTime(m as Record<string, unknown>),
  };
}

/**
 * Holt alle Seiten der Gästenachrichten einer Buchung (höchstens maxPages).
 * Reihenfolge wie von Smoobu geliefert.
 */
export async function fetchGuestMessages(smoobuId: number, maxPages = 5): Promise<{ messages: GuestMessage[]; complete: boolean }> {
  const out: GuestMessage[] = [];
  let page = 1;
  let pageCount = 1;
  do {
    const url = new URL(`${SMOOBU_API_BASE}/reservations/${smoobuId}/messages`);
    url.searchParams.set("page", String(page));
    // "true" liefert nur Nachrichten VOM Gast (Typ 1) — unsere eigenen (Typ 2) fehlten dann im Chat
    // und jeder Chat galt als unbeantwortet. Deshalb alle Nachrichten der Buchung holen.
    url.searchParams.set("onlyRelatedToGuest", "false");
    const res = await smoobuRequest("GET", url.toString());
    if (!res.ok) {
      throw new GuestMessageError(
        res.status === 404 ? "Buchung bei Smoobu nicht gefunden" : `Smoobu antwortet mit Status ${res.status}`,
        res.status
      );
    }
    const parsed = pageSchema.safeParse(await res.json().catch(() => null));
    if (!parsed.success) throw new GuestMessageError("Unerwartete Antwort von Smoobu (Nachrichten)");
    out.push(...parsed.data.messages.map(normalize).filter((m) => !isAutomationMessage(m)));
    pageCount = parsed.data.page_count ?? 1;
    page++;
  } while (page <= pageCount && page <= maxPages);
  return { messages: out, complete: page > pageCount };
}

/**
 * Systemnachrichten von Smoobu (Schlüssel-/Zugangsautomatik) sind kein Gespräch
 * mit dem Gast und würden „wartet auf Antwort“ verfälschen.
 */
export function isAutomationMessage(m: Pick<GuestMessage, "betreff" | "text">): boolean {
  return /^automation for booking/i.test(m.betreff ?? "") || /will be granted access/i.test(m.text);
}

/** Schickt eine Nachricht an den Gast. Nur nach Bestätigung aufrufen. */
export async function sendGuestMessage(smoobuId: number, messageBody: string, subject?: string): Promise<void> {
  const body = { ...(subject ? { subject } : {}), messageBody };
  const res = await smoobuRequest("POST", `${SMOOBU_API_BASE}/reservations/${smoobuId}/messages/send-message-to-guest`, body);
  if (res.status !== 201 && !res.ok) {
    const detail = await res
      .json()
      .then((j: { detail?: string; title?: string }) => j?.detail || j?.title || "")
      .catch(() => "");
    throw new GuestMessageError(`Senden fehlgeschlagen (Smoobu ${res.status}${detail ? `: ${String(detail).slice(0, 200)}` : ""})`, res.status);
  }
}

/**
 * Wartet der Gast auf Antwort? Ja, wenn die letzte Nachricht vom Gast ist.
 * Smoobu liefert keinen Zeitstempel je Nachricht; die Reihenfolge wird über die
 * Nachrichten-ID bestimmt (aufsteigend = später), falls numerisch.
 */
export function lastMessage(messages: GuestMessage[]): GuestMessage | null {
  if (!messages.length) return null;
  const numeric = messages.every((m) => /^\d+$/.test(m.id));
  if (!numeric) return messages[messages.length - 1] ?? null;
  return [...messages].sort((a, b) => Number(a.id) - Number(b.id))[messages.length - 1] ?? null;
}
