# Vils17-Kalender

## Projektbeschreibung

Ferienwohnungs-Management-App für zwei Ferienwohnungen in Vils/Tirol.
Zieht Buchungs- und Belegungsdaten aus **Smoobu** (Channel Manager), ermöglicht
Reinigungsplanung, Wäschebestellung und Reinigungszuweisung per Klick.

**Version 1**: Privat für Eigentümer + Mutter + Reinigungskräfte  
**Geplant**: Kommerzielles SaaS für beliebig viele Vermieter (Multi-Tenant)

---

## Tech Stack

| Schicht | Technologie | Begründung |
|---|---|---|
| Framework | Next.js 14 (App Router) | SSR + API-Routes + einfaches Render-Deploy |
| Styling | TailwindCSS + shadcn/ui | Schnell, konsistent, barrierefrei |
| Auth | NextAuth.js (credentials) | Einfach, erweiterbar zu Supabase Auth |
| ORM/DB | Prisma + Supabase PostgreSQL | Type-safe, Migrationen, später RLS |
| E-Mail | Nodemailer / Resend | Zuverlässiger SMTP-Versand |
| WhatsApp | Twilio | Optional, per ENV aktivierbar |
| Smoobu | REST API + Webhook | Echtzeit-Buchungsdaten |
| Wäsche-API | Eigener Adapter | Phase 1: Mock, Phase 2: echt |
| Sprache | next-intl | DE (primär) + EN |
| Deployment | Render (Web) + Supabase (DB) | Einfach, günstig, skalierbar |

---

## Lokales Setup

### Voraussetzungen
- Node.js 20+
- pnpm oder npm
- Supabase Projekt (kostenlos) oder lokale PostgreSQL

### Schritte

```bash
# 1. Repository klonen
git clone https://github.com/byfroehlich/Vils17-Kalender.git
cd Vils17-Kalender

# 2. Dependencies installieren
npm install

# 3. Umgebungsvariablen anlegen
cp .env.example .env.local
# .env.local mit echten Werten befüllen (siehe unten)

# 4. Datenbank-Schema anlegen
npx prisma migrate dev --name init

# 5. Erste Organization + Admin anlegen
npx prisma db seed

# 6. Entwicklungsserver starten
npm run dev
# → http://localhost:3000
```

---

## Umgebungsvariablen

Alle Variablen sind in `.env.example` dokumentiert. Für den lokalen Betrieb
`.env.local` anlegen (nie committen!).

### Supabase / Datenbank
```
DATABASE_URL=postgresql://postgres:[pw]@db.[ref].supabase.co:5432/postgres
DIRECT_URL=postgresql://postgres:[pw]@db.[ref].supabase.co:5432/postgres
```
→ Supabase Dashboard → Settings → Database → Connection String

### NextAuth
```
NEXTAUTH_URL=http://localhost:3000          # lokal
NEXTAUTH_SECRET=<random 32 chars>           # openssl rand -base64 32
```

### Smoobu
```
SMOOBU_API_KEY=<aus Smoobu Settings → API>
SMOOBU_WEBHOOK_SECRET=<selbst gewählt, auch in Smoobu eintragen>
```
API-Doku: https://docs.smoobu.com/

Genutzte Endpunkte:
- `GET /api/reservations` – Buchungen abrufen
- `GET /api/apartments` – Wohnungen abrufen

### E-Mail (SMTP)
```
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_USER=deine@email.de
SMTP_PASS=app-passwort
SMTP_FROM="Vils17 Kalender <noreply@vils17.de>"
```
Alternativ: Resend.com API Key verwenden (`RESEND_API_KEY=...`)

### Twilio WhatsApp (optional)
```
TWILIO_ENABLED=false
TWILIO_ACCOUNT_SID=...
TWILIO_AUTH_TOKEN=...
TWILIO_WHATSAPP_FROM=whatsapp:+14155238886
```
Nur aktiv wenn `TWILIO_ENABLED=true`.

### Wäsche-Lieferant (Phase 2)
```
LAUNDRY_API_ENABLED=false
LAUNDRY_API_URL=https://api.waesche-lieferant.de
LAUNDRY_API_KEY=...
```

### Cron + App
```
CRON_SECRET=<random string>
NEXT_PUBLIC_APP_URL=http://localhost:3000
```

---

## Architektur

### Multi-Tenant (von Anfang an)
Jeder Vermieter = eine **Organization**. Alle Daten sind an eine `organizationId`
gebunden. In V1 existiert genau eine Organization.

```
Organization
  ├── Users (ADMIN | CLEANER)
  └── Apartments
       └── Bookings
            └── CleaningAssignment
                 └── LaundryOrder (Phase 2)
```

Die `organizationId` ist in **jedem** DB-Modell vorhanden – so kann später
Multi-Tenancy ohne Datenmigration aktiviert werden.

### Channel Manager Adapter (`src/lib/channel-manager/`)
Jede Buchungsplattform bekommt einen eigenen Adapter. `sync.ts` arbeitet
nur mit dem normalisierten Format – nie mit rohen API-Antworten.

```
src/lib/channel-manager/
  types.ts     ← NormalizedApartment, NormalizedReservation, ChannelManagerAdapter
  smoobu.ts    ← SmoobuAdapter (Zod-validiert, alle Feldnamen-Varianten)
  index.ts     ← getChannelManagerAdapter() – später per Organization wählbar
```

**Neue Integration hinzufügen:**
1. `src/lib/channel-manager/bookingcom.ts` anlegen
2. `ChannelManagerAdapter` Interface implementieren
3. In `index.ts` per `org.channelManager` auswählen
4. `sync.ts` bleibt unverändert

**Zod-Validierung:** Jeder Adapter validiert die rohe API-Antwort mit Zod.
Unbekannte Felder werden durchgelassen (`.passthrough()`), fehlende
Pflichtfelder erzeugen einen Warning-Log statt einen Crash.

### Smoobu Sync
- **Cron**: alle 15 Min ruft Render Cron `POST /api/bookings/sync` auf
- **Webhook**: `POST /api/smoobu/webhook?token=<SMOOBU_WEBHOOK_SECRET>` — stößt
  einen vollständigen Sync an. In Smoobu genau diese URL inkl. `token` eintragen
  (Smoobu signiert Webhooks nicht; ohne Token wird jeder Aufruf abgelehnt).
  Ausnahme `newMessage` (Mathias 28.11.2026, `src/lib/guest-message-webhook.ts`): kein Sync, sondern sofort
  Push „💬 Neue Gästenachricht“ (Wohnung + Anreisetag, ohne Name/Text) an Admin/Verwaltung und Eingangszeit in
  `GuestMessageSeen` (≈ minutengenau). Eigene Antworten und unbekannte Buchungen melden nichts; derselbe Webhook
  zweimal → eine Meldung. Smoobu schickt alle Ereignisse an dieselbe URL (keine Auswahl je Ereignis).
  Tests: `tests/gaestenachricht-webhook.test.ts`.
- **Selbstaktualisierung**: Jede geöffnete App ruft `POST /api/sync/auto` beim
  Öffnen, beim Zurückholen aus dem Hintergrund und alle 3 Min auf
  (`src/components/pwa/AutoRefresh.tsx`). Der Server synchronisiert nur, wenn
  der letzte Lauf älter als 10 Min ist — die Daten bleiben damit aktuell, auch
  wenn der Cron ausfällt.
- **Manuell**: Admin kann Sync per Button auslösen
- Alle Wege laufen über `src/lib/sync-runner.ts`: höchstens ein Sync pro
  Organization gleichzeitig, `Organization.lastSyncAt` wird gesetzt. Das
  Dashboard zeigt „vor X Min aktualisiert" — gelb ab 30 Min, dann läuft der
  Cron nicht.

### PWA (installierbar auf Android + iOS)

Die App lässt sich auf dem Startbildschirm installieren und läuft dann ohne
Adressleiste (`display: standalone`).

```
public/manifest.json            name, start_url "/", scope, standalone, Icons, Shortcuts
public/icon-192.png             Android Startbildschirm
public/icon-512.png             Splashscreen / App-Übersicht
public/icon-maskable-512.png    Android adaptive Icons (Inhalt in sicherer Zone)
public/apple-touch-icon.png     iOS (180px)
public/sw.js                    Service Worker: Push + fetch-Handler + Offline
public/offline.html             Anzeige ohne Verbindung
src/components/pwa/ServiceWorkerRegistration.tsx   registriert sw.js auf allen Seiten
src/components/pwa/InstallPrompt.tsx               Installieren-Knopf (Android) / Anleitung (iOS)
```

**Icons neu erzeugen** (nach Design-Änderung):
```bash
npm i --no-save sharp && node scripts/generate-icons.mjs
```

**Caching-Regel — wichtig:** Seiten und `/api/*` werden **nie** zwischengespeichert,
weil sie kontoabhängige Daten enthalten. Gecacht werden nur `/_next/static/*`
(unveränderlich, Hash im Namen) und die Offline-Seite. Diese Regel beim Erweitern
des Service Workers beibehalten.

**Service Worker aktualisieren:** `VERSION` in `public/sw.js` hochzählen — alte
Caches werden beim Aktivieren automatisch gelöscht.

**App-Rahmen — das Fenster scrollt nie:** Das Dashboard-Layout ist ein fester
Rahmen in Bildschirmgröße (`position: fixed; inset: 0`). Gescrollt wird nur der
Inhaltsbereich `<main id="app-scroll">`. Grund: Scrollt das Fenster, verschiebt
iOS es beim Öffnen der Tastatur und setzt es in der installierten App teils nicht
zurück — Topbar und Menüleiste bleiben dann verrutscht. Weil das Fenster immer
auf 0 stehen muss, setzt `IosViewportFix` jede Verschiebung zurück.
- Scroll-Sperre für Dialoge: `<ScrollLock />` sperrt `#app-scroll` (nicht den Body).
- Scroll-Position: `ScrollMemory` setzt neue Seiten nach oben und stellt beim
  Zurückgehen die alte Position wieder her (das übernimmt der Browser bei einem
  inneren Scroll-Bereich nicht mehr selbst).
- Nie `window.scrollTo` / `window.scrollY` für Inhalte verwenden — immer
  `document.getElementById("app-scroll")`.

### Push-Benachrichtigungen

**iPhone (iOS 16.4+):** Push funktioniert nur in der über „Teilen → Zum
Home-Bildschirm" installierten App, nicht im Safari-Tab. Die Erlaubnis muss
direkt aus einem Tipp angefragt werden — deshalb fragt nur die Glocke
(`PushToggle`), und dort ist `Notification.requestPermission()` das erste
`await`. `PushSubscriber` fragt nie selbst, er hält nur bestehende Anmeldungen
mit dem Server synchron.

**Testen:** Bei aktiven Benachrichtigungen öffnet ein Tipp auf die Glocke ein
Menü mit „Testnachricht senden" (`POST /api/push/test`, nur an die eigenen
Geräte) und „Ausschalten". Die Antwort sagt, woran es hängt: VAPID fehlt,
Gerät nicht angemeldet, Anmeldung abgelaufen oder Versand fehlgeschlagen.

| Ereignis | Empfänger | Auslöser |
|---|---|---|
| Reinigung erledigt | Admin/Verwaltung | `cleaning-status` |
| Reinigung abgesagt / wieder frei | Admin/Verwaltung + Reiniger | `cleaner-unavailable` |
| Reinigung zugesagt | Admin/Verwaltung | `claim` |
| Neuer Auftrag / zugewiesen | betroffene Reinigungskraft | Sync, `assign` |
| Tagesstatus (ab 7 Uhr, 1× täglich) | Admin/Verwaltung: alle heutigen; Reiniger: eigene | `src/lib/notifications.ts` |
| Reinigung frei (≤ 10 Tage) | Reiniger | `runReminders` |
| Ohne Reinigungskraft (≤ 7 Tage) | Admin/Verwaltung | `runReminders` |
| Wäsche reicht nicht (Bestand, 14 Tage) — einmal je Lage, „Kurzfristig“ bei Engpass ≤ 3 Tage | Admin/Verwaltung | `maybeSendLaundryAlert` (in `runReminders`) |
| Neue Gästenachricht (sofort) | Admin/Verwaltung | Smoobu-Webhook `newMessage` |
| Gästechat wartet > 2 h (alle kommenden Buchungen; gleiche Lage erst nach 24 h erneut, 7–21 Uhr) | Admin/Verwaltung | `maybeSendChatReminder` (in `runReminders`) |

Warnungen werden gebündelt (eine Nachricht pro Art) und pro Auftrag nur einmal
verschickt (`*ReminderSentAt`). Ausnahme Wäsche (31.10.2026): keine Warnung pro Buchung mehr, sondern
eine pro **Lage** des Kellerbestands (Fingerabdruck in `Organization.laundryAlertKey`, siehe Wäsche-Abschnitt).
Der Tagesstatus enthält keine Wäsche-Zeile mehr. `runReminders` und `maybeSendDailyStatus` laufen
im Cron `push-reminders` **und** als Rückfallebene in `/api/sync/auto` — beides
ist idempotent.

Datumslogik: Buchungsdaten liegen als UTC-Mitternacht des Kalendertags vor.
Verglichen wird über den Kalendertag in Europe/Vienna (`viennaDateKey`), die
Anzeige formatiert mit `timeZone: "UTC"`.

### Reinigungssätze (`src/lib/rates.ts`)

Ein Auftrag kostet nicht pauschal den Satz der Reinigungskraft. Es gibt einen
**Sondersatz pro Wohnung** (z.B. 70 € für Vanessa im Penthouse), und Sätze
werden beim Erledigen **festgeschrieben**.

```
Apartment.cleaningRate / cleaningRateCleanerId / cleaningRateFrom
   → vereinbarter Sondersatz, für wen, gilt für Buchungen ab Zeitpunkt
Booking.premiumRate / premiumRateCleanerId
   → beim Eingang der Buchung von der Wohnung übernommen, danach unverändert
      (= die Markierung „70-€-Buchung")
CleaningAssignment.rate
   → beim Erledigen festgeschrieben; gilt dann für immer
```

Regeln (`effectiveRate`): festgeschriebener Satz → sonst Sondersatz, wenn genau
die vereinbarte Person reinigt → sonst normaler Satz der Reinigungskraft.
**Vertretungen bekommen ihren eigenen Satz**, nicht den Sondersatz.

- Sondersatz ändern (Einstellungen → Unterkunft bearbeiten) wirkt **nie
  rückwirkend**: `cleaningRateFrom` wird auf „jetzt" gesetzt, bestehende
  Buchungen behalten ihren Vermerk. Änderungen landen im Audit-Log.
- Alle Ansichten bekommen `rate`/`isPremium` fertig vom Server — nie im Client
  aus `cleaner.cleanerRate` rechnen, sonst stimmen Sondersatz und Historie nicht.
- Markierung: `RateBadge` („70 €"); durchgestrichen, wenn eine Vertretung reinigt.
- **Abrechnungsmonat = Monat des „Erledigt“-Klicks** (Entscheidung Mathias 15.11.2026, `src/lib/billing-month.ts`):
  `CleaningAssignment.completedAt` wird beim Erledigen gesetzt (bleibt beim erneuten Speichern, Zurücknehmen löscht ihn).
  Vorher zählte der Abreisemonat der Gäste, für die gereinigt wurde — Reinigung 26.10. landete so im November.
  Altbestand per Migration: Zeitpunkt aus dem Audit-Log, sonst Reinigungstag. Abrechnung, „als ausgezahlt markieren“
  (`/api/billing/payout`) und MCP `auszahlungen_reinigung` nutzen alle `billingMonth`. „Ausgezahlt“ hängt am Auftrag.
- Prüfen: `npm run test:rates`

### MCP-Schnittstelle (`/api/mcp`, `src/lib/mcp/`)

Claude greift per MCP (Streamable HTTP, zustandslos, JSON-Antworten) direkt zu.
Bedienung und Einbindung: [README.md](README.md).

```
src/app/api/mcp/route.ts      POST, eigene Bearer-Prüfung, 60/min pro Token, kein CORS
src/lib/mcp/tokens.ts         Token v17_…, SHA-256-Hash, Scopes
src/lib/mcp/tool.ts           defineTool, runTool (Scope, zod strict, Audit mcp.<tool>)
src/lib/mcp/server.ts         McpServer pro Anfrage, nur Tools der Token-Scopes
src/lib/mcp/tools/*.ts        bookings, cleaning (inkl. wochenplan), finance (lesen), write (schreiben),
                              guests (Gästechat über Smoobu)
src/lib/booking-actions.ts    assignCleaner / setAssignmentNotes / setGuestCount —
                              gemeinsam für App-Routen UND MCP
/settings/schnittstelle       Token anlegen (Klartext einmalig), widerrufen
```

Regeln:
- Neue Fachlogik nie im Tool selbst, sondern als Server-Funktion, die auch die
  App-Route nutzt (siehe `booking-actions.ts`, `runAutoSync`).
- Schreib-Tools: `write: true`, Parameter `bestaetigt`; ohne `true` nur `preview(…)`.
- Kein Löschen, keine Preis-/Smoobu-Änderungen.
- Gästenachrichten (Entscheidung Mathias 30.10.2026): lesen mit `messages:read`, senden nur über
  `gast_antworten` (`messages:write`) mit `bestaetigt: true` — Text vorher von Mathias freigeben.
  Nachrichtentexte nie ins Audit-Log (`src/lib/guest-messages.ts`, `tools/guests.ts`).
- Wäsche wird auf der Website der Wäscherei bestellt; `waesche_status` hält nur den Stand fest.
- Antworten: Geld via `money()`, Kalendertage `YYYY-MM-DD`, Zeitpunkte `viennaIso()`,
  Listen mit `limit`/`cursor`.
- Tests: `npm test` (vitest gegen PGlite, `tests/`), `npm run mcp:pruefen` gegen eine laufende App.

**OAuth 2.1 für claude.ai (`src/lib/oauth/`)** — die App ist zugleich Autorisierungsserver:
```
config.ts     TTLs, publicOrigin (NEXT_PUBLIC_APP_URL), erlaubte Rücksprung-Adressen, CIMD-Hosts
clients.ts    Dynamic Client Registration + Client-ID-Metadaten-Dokumente (nur claude.ai/claude.com)
authorize.ts  Prüfung der Anfrage; vor geprüfter redirect_uri nie weiterleiten
flow.ts       signierte Zustimmung, Code (PKCE S256), Token-Paar, Rotation, Verbindung trennen
app/.well-known/…, app/oauth/{authorize,authorize/approve,register,token,revoke}
```
- Zugriffstoken = normales `McpToken` mit `expiresAt` (1 h), `resource` (Zielgruppe) und
  `oauthFamilyId` (Verbindung). `verifyToken` prüft Ablauf und Zielgruppe.
- Nur ein aktiver ADMIN darf zustimmen; auch Erneuerungen prüfen das erneut.
- Code doppelt eingelöst oder altes Refresh-Token wiederverwendet → ganze Verbindung gesperrt.
- CORS nur für Metadaten/Register/Token/Revoke — nie für `/api/mcp`.
- OAuth-Token erscheinen nicht in der Token-Liste, sondern als „Verbindung“ mit „Trennen“.
- Tests: `tests/oauth.test.ts` (kompletter Ablauf, PKCE, Wiederverwendung, Zielgruppe, Rollen).

### Hunde & Hundegebühr (`src/lib/pets.ts`, `src/lib/pet-actions.ts`)

Entscheidung Mathias 30.10.2026: **15 € pro Hund und Nacht**, beide Wohnungen.
- Airbnb kassiert selbst (über Smoobu eingestellt) → in der App nur „kassiert das Portal“.
- Booking.com berechnet nichts und überträgt Haustiere nicht → Hund wird erkannt aus
  Portalnotiz (beim Sync) und Gästechat (`hunde_pruefen`, Button „Chat auf Hund prüfen“).
- `petSource`: `manual` (Eingabe, wird nie überschrieben) | `notice` | `chat`; `petHint` = Fundstelle.
- Gebühr: `petFeeStatus` null (offen) → REQUESTED → PAID / WAIVED. Anfordern per Nachricht über
  Smoobu, Text vorher freigeben. Text kurz, ohne Gedankenstriche (Entscheidung Mathias 28.11.2026): bar geben, auf den Küchentisch legen oder per PayPal; `PET_FEE_PAYMENT_TEXT` = PayPal-Link, fehlt er, entfällt PayPal im Text (Senden trotzdem möglich).
  Text in du-Form für Gäste vor Ort.
- Seite `/messages` („Gäste“): wartende Chats + offene Hundegebühren. Wochenplan warnt.
- **Anfordern erst bei Anreise** (Entscheidung Mathias 31.10.2026): Die Gebühr wird verlangt, wenn die Gäste vor Ort
  sind — „Zu erledigen“ zeigt die Hundegebühr erst ab dem Anreisetag (`checkIn ≤ heute ≤ checkOut`), nie vorab.
- **Alle kommenden Buchungen** (Mathias 28.11.2026, „Uns entgehen zu viele Nachrichten“): `findUnansweredChats` prüft ohne
  Anreise-Fenster jede Buchung mit Abreise ab heute (bis 150, 6 parallel) — vorher nur Anreisen ≤ 30 Tage, Fragen zu Buchungen
  im Februar/Mai blieben so wochenlang liegen. Gilt für „Zu erledigen“, `/messages` und MCP `offene_gaestenachrichten`.
  Erinnerung `src/lib/guest-chat-reminder.ts`: stündlich geprüft, was > 2 h offen ist, wird gemeldet (ohne Name/Text).
  Tests: `tests/gaestechat-erinnerung.test.ts`.
- **Gästechat „Erledigt – keine Antwort nötig“** (Entscheidung Mathias 31.10.2026): Knopf je Chat auf `/messages`
  (`POST /api/bookings/[id]/chat-done`, `markChatDone`), MCP `gaestechat_erledigt` (messages:write, `bestaetigt`).
  Gespeichert wird die ID der letzten Gastnachricht (`Booking.chatDoneMessageId`); schreibt der Gast erneut, ist der
  Chat wieder offen. An den Gast geht nichts. Tests: `tests/chat-erledigt.test.ts`.
- **Zeitpunkt der Gästenachricht** (`src/lib/message-seen.ts`, Entscheidung Mathias 31.10.2026): Die Nachrichten-Schnittstelle
  liefert laut Doku keinen Zeitpunkt je Nachricht (nur `GET /api/threads` nennt `latest_message.created_at`). Seit 28.11.2026
  setzt der Webhook `newMessage` die Eingangszeit fast minutengenau. Liefert die Antwort doch ein Feld (`createdAt`, `date` …), gilt es (`GuestMessage.zeit`);
  sonst merkt sich die App den ersten Abruf (`GuestMessageSeen.firstSeenAt`, Hinweis-Scan alle 30 Min + Seitenaufruf)
  → „eingegangen spätestens …“. Beim allerersten Abruf eines Chats vorhandene Nachrichten: „Zeit unbekannt (älter)“.
  Anzeige auf `/messages`, MCP `offene_gaestenachrichten` (`eingegangen`). Tests: `tests/nachricht-zeit.test.ts`.

### Post: Wischen zum Löschen (`src/components/mail/SwipeRow.tsx`)
Entscheidung Mathias 31.10.2026: In der Mail-Liste wie in Apple Mail nach links wischen → roter „Papierkorb“-Knopf;
weit wischen (> 45 % Breite) verschiebt sofort in den Papierkorb (wiederherstellbar, kein Löschen). Senkrechtes
Scrollen bleibt unberührt; im Papierkorb-Ordner ist Wischen aus.

### Wäsche: Mengen, Bestand, Bestellung (`laundry-quantity.ts`, `laundry-order.ts`, `laundry-proposal.ts`)

Regel Mathias 30.10.2026, pro Anreise: 1 Badvorleger, Küchentücher (Einstellung);
je Gast Waschlappen, kleines + großes Handtuch, Kissen- + Bettbezug.
- **Spannbettlaken nach Größe** — nur 90 und 180, kein 200er (Mathias 14.12.2026): `Apartment.laundryBeds` = Betten in
  Belegungsreihenfolge, je belegtem Bett ein Laken. Penthouse: zwei Betten mit 180er-Laken (je 2 P.), Büro-Couch
  100×200 (1 P., 90er Laken). Lodge: Bett + Ecksofa, beide mit 180er-Laken (je 2 P.). Ohne Liste: ein 180er je 2 Gäste.
  Gesetzt per Migration `20261030235000_laundry_beds_vils17`, Breite 200 → 180 per `20261214120000_kein_spannbettlaken_200`
  (dort auch `sheets200` = 0 aus Bestand/Lieferungen/Reserve entfernt), ändern per MCP `waesche_betten` (nur 90/180).
- **Nie auf den Punkt:** Reserve je Teil (`Organization.laundryReserve`, Vorgabe `DEFAULT_RESERVE`),
  die nach allen Anreisen immer im Keller bleibt (Runterfallen, Flecken, getrennte Betten).
- **Bestand im Keller** (beide Wohnungen gemeinsam): `LaundryCount` (Zählung gilt am Ende des Tages),
  fortgeschrieben mit Anreisen (−) und `LaundryDelivery` (+ ab bestätigter Ankunft `arrivedAt`).
- Bestellmenge = Bedarf (Anreisen im Zeitraum) + Reserve − Bestand heute − schon bestellt; nie < 0.
  Warnung, wenn ein Teil vor einer Lieferung ausgeht.
- Seite `/laundry` (Bestand zählen, Bestellung festhalten, Reserve ändern), MCP `waesche_bedarf`,
  `waesche_bestand_erfassen`, `waesche_lieferung_erfassen`, `waesche_lieferung_angekommen`, `waesche_reserve`.
- Bestellt wird auf der Website der Wäscherei; die App rechnet und hält fest.

**Wäsche nach Bestand statt pro Buchung (Entscheidung Mathias 31.10.2026):**
- Es gibt **keine** Wäsche-Warnung und keinen Wäsche-Status mehr pro Buchung (Dashboard, Buchungsliste,
  Reinigungsplan, Buchungsdetail, Tagesstatus, MCP `reinigungen`/`wochenplan`). Die Spalten
  `CleaningAssignment.laundryStatus`/`laundryReminderSentAt` bleiben in der DB (nicht destruktiv);
  MCP `waesche_status` ist als veraltet beschrieben. Das Buchungsdetail zeigt nur noch die Menge für diese Anreise.
- Einziges Wäsche-Signal: **„Wäsche reicht nicht ab <Tag> – bestellen“**, wenn `planLaundry` für die nächsten
  14 Tage (`LAUNDRY_ALERT_DAYS`) eine Bestellmenge > 0 oder einen Engpass vor einer Lieferung meldet
  (`laundryAlert`). `plan.firstShortage` = erster Anreisetag, an dem ein betroffenes Teil unter die Reserve fällt,
  mit den Anreisen dieses Tages (Wohnung, Gäste). Zeile „Wäsche bestellen“ in „Zu erledigen“ (rot bei Engpass ≤ 3 Tage, öffnet `/laundry` mit Bestellmenge je Teil und „Bestand reicht bis …“), Wochenplan-Warnung
  `waesche_reicht_nicht`, Push an Admin/Verwaltung. Ohne erfassten Bestand keine Warnung, nur Hinweis „Bestand erfassen“.
- **Push dynamisch je Lage** (Saison: laufend kurzfristige Buchungen/Stornos): Fingerabdruck aus erstem Engpasstag,
  betroffenen Teilen, Bestellmenge und Engpässen vor Lieferung in `Organization.laundryAlertKey`. Gleiche Lage →
  keine Wiederholung (App-Takt alle 5 Min); neue Buchung/Storno/Gästezahl ändert die Lage → neue Meldung;
  reicht es wieder → Fingerabdruck gelöscht. Nachts (21–7 Uhr) wird nichts gesendet, die Meldung kommt ab 7 Uhr.
  Titel z.B. „🧺 Wäsche reicht nicht ab Sa 07.11. (Penthouse, 2 Gäste)“, bei Engpass ≤ 3 Tage „⚠️ Kurzfristig: …“.
- **Unbekannte Gästezahl:** Liefert Smoobu kein `adults` (Booking.com), setzt der Sync den Notwert 1 und
  `Booking.guestCountUnknown = true`. Die Wäscheplanung rechnet dann vorsichtig mit der **vollen Belegung**
  der Wohnung (Summe der Schlafplätze aus `laundryBeds`, `planningGuestCount`); Meldungen sagen „… Gäste angenommen“.
  Eine von Hand / per Portal-Mail korrigierte Zahl (`guestCountManual`) gilt immer.
- **Lieferung im Keller angekommen:** `LaundryDelivery.arrivedAt`. Eine Lieferung zählt erst zum Bestand, wenn sie
  bestätigt ist (Knopf „Im Keller angekommen“ auf `/laundry`, `confirmLaundryDelivery`, MCP
  `waesche_lieferung_angekommen` mit Vorschau/`bestaetigt`, optional tatsächlich gelieferte Mengen). Bis dahin gilt
  sie als „unterwegs“ und mindert die Bestellmenge — auch wenn der Liefertag vorbei ist (dann „überfällig“, wird
  ab heute erwartet). Migration: bisherige Lieferungen mit erreichtem Liefertag gelten als angekommen.
- Tests: `tests/notifications-waesche.test.ts`, `tests/hunde-waesche.test.ts` (planLaundry, Ankunft).

### Gästezahl unbestätigt (`src/lib/guest-count.ts`)

Entscheidung Mathias 31.10.2026: Liefert ein Kanal (v.a. Booking.com über Smoobu) keine verlässliche
Gästezahl, darf das **nicht still auf einen Notwert fallen** — es wird groß angezeigt und muss geklärt werden.
- Erkennung im Sync: Smoobu ohne `adults` oder mit `adults = 0` → `Booking.guestCountUnknown = true`,
  `guestCount` = Notwert 1 (+ Kinder). Bei jedem Sync neu gesetzt, solange nicht korrigiert.
- **Unbestätigt** = `guestCountUnknown && !guestCountManual` (`isGuestCountUnconfirmed`, Filter
  `UNCONFIRMED_GUEST_COUNT`). Quelle (`guestCountSource`): smoobu | von_hand | portal_mail | unbekannt.
- Anzeige: Zeile „Gästezahl unbekannt“ in der Dashboard-Karte „Zu erledigen“ (rot bei Anreise ≤ 7 Tage, Link zur Buchung),
  rotes Badge in Dashboard-Karten und Buchungsliste, roter Kasten im Buchungsdetail mit „… bestätigen“.
- Push an Admin/Verwaltung **einmal je Buchung**, sobald die Anreise ≤ 30 Tage entfernt ist
  (`guestCountReminderSentAt`, in `runReminders`); Tagesstatus nennt die Anzahl offener Gästezahlen (30 Tage).
- Wäsche: Planung mit voller Belegung (siehe Wäsche-Abschnitt); Wäsche-Push und Dashboard-Hinweis sagen
  „enthält N unbestätigte Gästezahl(en)“.
- Klären: (a) Portal-Mail-Import trägt die Zahl ein — auch wenn sie dem Platzhalter entspricht, gilt sie dann als
  bestätigt (`guestCountSource = "email"`); „Jetzt prüfen“ in den Einstellungen. (b) Eingabe/Bestätigen in der Buchung
  (`setGuestCount`). (c) MCP: `buchungen_list` mit `gaestezahl_quelle`/`gaestezahl_bestaetigt`, Lese-Tool
  `gaestezahl_offen`, dann `gaestezahl_korrigieren`.
- Tests: `tests/gaestezahl.test.ts`.

### Portal-Mail-Import (`src/lib/email-import/`)

Smoobu liefert für manche Kanäle (v.a. Booking.com) **keine Gästezahl** und für
kein Portal Haustierangaben. Direkte APIs sind nicht verfügbar — Airbnb und
Booking.com vergeben Zugang ausschließlich an zertifizierte Partner, nicht an
einzelne Vermieter. Die Bestätigungsmails der Portale enthalten die Angaben
dagegen im Klartext.

```
src/lib/email-import/
  parse.ts   ← reine Parser (Booking.com + Airbnb, DE + EN) — testbar
  match.ts   ← Zuordnung Mail → Buchung über Name, Anreisedatum, Kanal
  imap.ts    ← holt neue Mails der letzten 7 Tage (BODY.PEEK, markiert nichts als gelesen)
  run.ts     ← Ablauf: lesen → parsen → zuordnen → ergänzen → protokollieren
```

**Einrichtung:** Portalmails in ein Postfach weiterleiten, dann in Render
`IMAP_HOST`, `IMAP_USER`, `IMAP_PASS` setzen (Gmail: App-Passwort, IMAP im Konto
aktivieren). Cron `email-import` läuft alle 30 Minuten; in den Einstellungen gibt
es zusätzlich „Jetzt prüfen" und ein Protokoll der letzten 25 Mails.

**Regeln:**
- Eine von Hand gesetzte Gästezahl wird nie überschrieben (`guestCountSource`
  unterscheidet `"manual"` von `"email"`).
- Ohne eindeutige Zuordnung wird nichts geändert, sondern als `UNMATCHED` bzw.
  `AMBIGUOUS` protokolliert.
- Jede Mail wird über ihre `messageId` genau einmal verarbeitet (`EmailImport`).

**Parser prüfen:** `npm run test:mail` — 35 Prüfungen gegen realistische
Mailtexte. Die Parser sind der fragile Teil: Ändern die Portale ihre Vorlagen,
zuerst hier nachziehen und den Test erweitern.

### Postfach / Mail-Bereich (`src/lib/mailbox/`, Seite `/mail` „Post“)

Entscheidung Mathias 31.10.2026: **info@vils17.at** (Strato) ist das zentrale Postfach für
alles rund ums Haus — Portale, Gäste, Behörden. Lesen und Senden direkt in der App
(kleines Mailprogramm), parallel nutzbar in Apple Mail.

```
src/lib/mailbox/config.ts   Zugang aus ENV; smtpTransport() auch für Reinigungsmails
src/lib/mailbox/index.ts    listFolders, listMessages, getMessage, getAttachment, updateMessage, sendMail
src/app/api/mail/*          folders, messages, messages/[uid] (GET/PATCH), …/attachments/[i], send (multipart)
src/components/mail/MailApp.tsx   Liste → Mail → Antworten/Weiterleiten/Neu, Anhänge, Suche, Ordner
src/lib/mcp/tools/mail.ts   postfach, mail_lesen (messages:read), mail_senden, mail_papierkorb, mail_endgueltig_loeschen (messages:write, bestaetigt)
```

ENV (Render): `IMAP_HOST=imap.strato.de`, `IMAP_USER=info@vils17.at`, `IMAP_PASS`,
`SMTP_HOST=smtp.strato.de`, `SMTP_PORT=465` (SMTP_USER/SMTP_PASS fallen auf IMAP zurück), optional `MAIL_FROM_NAME`.

Regeln:
- Quelle ist immer der Server (IMAP) — die App speichert keine Mails. Öffnen in der App markiert
  als gelesen; Lesen über MCP und der Portal-Import markieren **nichts**.
- Gesendete Mails: dieselben Bytes gehen raus und landen in „Gesendet“; Antworten setzen
  In-Reply-To/References und markieren das Original als beantwortet. Bcc steht nicht im Kopf.
- HTML-Mails nur im Sandbox-iframe ohne Skripte; fremde Bilder erst auf „Bilder laden“.
  Anhänge immer als Download (`application/octet-stream`).
- Audit `mail.sent` nur mit Anzahl Empfänger/Anhänge — nie Adressen, Betreff oder Text.
  `sanitizeForAudit` lässt keine Strings mit `@` durch.
- **Kein IMAP-SEARCH:** liefert bei Strato keine Treffer. Liste über Sequenznummern, Suche/Filter
  clientseitig über die neuesten 1000 Mails (Absender, Empfänger, Betreff — nicht im Text).
- Aufräumen über MCP (Entscheidung Mathias 21.11.2026): `mail_papierkorb` verschiebt in den Papierkorb (wiederherstellbar),
  `mail_endgueltig_loeschen` löscht **nur aus dem Papierkorb** — beide `messages:write`, Vorschau mit Absender/Betreff,
  dann `bestaetigt`. Audit `mail.trashed` / `mail.deleted` nur mit Anzahl. In der App nur „Papierkorb“.
- Tests: `tests/mailbox.test.ts` (gefälschter IMAP-Server, abgefangener SMTP).

### Mängel & Einkauf (`src/lib/issues.ts`, Seite `/issues` „Mängel“)
Entscheidung Mathias 31.10.2026: Beim „Erledigt“ muss die Reinigungskraft drei Pflichtfragen beantworten
(`CompletionCheckDialog`): Ist alles heil? (sonst Text + optional Foto) und Muss Verbrauchsmaterial
nachgekauft werden? (sonst Text) und alle Abflüsse geprüft (Duschen, Waschbecken, Spüle)? (bodentiefe Duschen setzen sich schnell zu;
sonst Text → Mangel „Abfluss: …“, Ergänzung 31.10.2026). Ohne Antworten lehnt `cleaning-status` das Erledigen für CLEANER ab.
- Jede Meldung = `Issue` (DAMAGE | SUPPLY), hängt am **Aufenthalt davor** (`previousBookingId`, möglicher
  Verursacher). Bei Airbnb wird die Frist „Gast anschreiben bis Abreise + 14 Tage“ angezeigt.
- Push sofort an Admin/Verwaltung; Foto in der DB (verkleinert, max. 3 MB), Abruf nur Admin/Verwaltung.
- Admin kann Einträge von Hand anlegen und erledigen; MCP `maengel` (cleaning:read), `mangel_erfassen` (cleaning:write).
- Audit ohne Freitext. Tests: `tests/issues.test.ts`.

### Hinweis für die Reinigung & Sonderwünsche (`src/lib/special-requests.ts`, `src/lib/note-suggestions.ts`)
Entscheidung Mathias 31.10.2026: **ein Feld** — `CleaningAssignment.notes` = „Hinweis für die Reinigung“
(kein eigenes Sonderwunsch-Feld). Bestehende Hinweise bleiben unverändert.
- **Markierung:** Aufträge mit Hinweis tragen das Badge `NoteBadge` („⭐ Hinweis“, bernsteinfarben) in allen Auftrags-
  ansichten (MyJobsList, MyJobsCalendar, CleanerDashboard, CleaningSchedule, UpcomingBookings, BookingTable);
  der Text steht ganz oben im Auftrag bzw. im Buchungsdetail. Aufträge ohne Hinweis sehen aus wie vorher.
- **Quelle Gästechat:** Mathias pflegt Hinweise nicht von Hand. `scanNoteSuggestions` (in `runAutoSync`, gedrosselt
  über `Organization.noteScanAt`, 30 Min) liest die Smoobu-Chats der Anreisen der nächsten 60 Tage; Stichwörter
  DE + EN stehen nur in `special-requests.ts` (Kinderbett, Hochstuhl, Zustellbett, Sofa als Bett, getrennt/beide
  Schlafzimmer, früher Check-in, später Check-out …; Verneinung davor zählt nicht). Je Gastnachricht höchstens ein
  `NoteSuggestion` (unique `organizationId + messageId`), Status PENDING → ACCEPTED/REJECTED, Auszug ≤ 200 Zeichen.
  Push an Admin/Verwaltung „Sonderwunsch erkannt: <Wohnung> <Anreisetag> – übernehmen?“.
- **Bestätigen:** Seite `/messages` („Gäste“) Kasten „Hinweise für die Reinigung bestätigen“ (Text änderbar,
  Zusatzbetten) → `POST /api/note-suggestions/[id]`; MCP `hinweis_vorschlaege` (messages:read), `hinweis_uebernehmen`
  (cleaning:write, `bestaetigt`, `verwerfen`). Übernehmen hängt an `notes` an (nicht doppelt) und schickt der
  zugewiesenen Reinigungskraft eine Push-Nachricht. Audit ohne Nachrichtentext.
- **Zusatzbetten:** `CleaningAssignment.extraBeds` (0–3), beim Übernehmen oder im Buchungsdetail
  (`PATCH /api/bookings/[id]/extra-beds`, `setExtraBeds`). `arrivalQuantity` rechnet je Zusatzbett ein
  90er Spannbettlaken, einen Bett- und einen Kissenbezug dazu (planLaundry, Buchungsdetail).
- Tests: `tests/hinweise.test.ts`.

### Abreisen der Vorgäste für Reinigungskräfte (`src/lib/departures.ts`, `src/lib/departure-format.ts`)
Entscheidung Mathias 31.10.2026: Reinigungskräfte sehen nur ihre eigenen Aufträge (die Anreise, die sie
vorbereiten), aber nicht, wann die Gäste davor abreisen — sie können nicht planen, ob am gleichen Tag oder schon
am Vortag gereinigt werden kann.
- **Server liefert** (`getMyJobsData` → `loadDepartureData`): `departures` = Abreisen **beider** Wohnungen
  (bestätigte Buchungen, ca. 45 Tage zurück bis 400 Tage voraus) **ohne Gastnamen**, für ALLE Reinigungskräfte —
  auch wenn es nicht ihre Reinigung ist; an jedem Auftrag `previousDeparture` (`findPreviousDeparture`: letzte
  Abreise in derselben Wohnung am/vor dem Anreisetag; > 30 Tage leer → null).
- **Kalender** (`MyJobsCalendar`): dezente, grau gestrichelte Markierung „↗P“/„↗L“ unter der Tageszahl, im
  Tagesdetail „Abreise <Wohnung>“; eigene Reinigungen bleiben dominant. Legende „Abreise (alle Wohnungen)“.
- **An jedem Auftrag** (`PreviousDepartureLine`, MyJobsList, CleanerDashboard, Kalender-Tagesdetail):
  „Vorgäste reisen ab: Mi 04.11. (gleicher Tag)“ / „(Vortag frei)“ / „(3 Tage vorher frei)“, ohne Vorgäste
  „Keine Vorgäste davor – Wohnung frei“.
- Tests: `tests/abreisen.test.ts`.
- **Kalender vergrößern** (Wunsch Kerstin 14.11.2026, `src/components/ui/ZoomArea.tsx`): Monatsansicht mit zwei Fingern
  auseinanderziehen oder −/+ (100–250 %), breiter als der Bildschirm → seitlich wischen. Die Seite selbst zoomt weiterhin
  nicht (Viewport gesperrt, siehe App-Rahmen). Gewählte Größe merkt sich das Gerät (`localStorage`, darf fehlen).

### Schlafzimmer-Frage bei 2 Gästen (`src/lib/bedroom-question.ts`)
Entscheidung Mathias 31.10.2026: In Wohnungen mit `Apartment.askSeparateBedrooms = true` (per Migration nur das
Penthouse) bekommt jede künftige Buchung (Anreise ab morgen) mit **genau 2 bestätigten Gästen** (nicht
`isGuestCountUnconfirmed`) **einmal** eine feste Nachricht über Smoobu (`sendGuestMessage`):
ein Schlafzimmer oder getrennt in beiden? Texte DE/EN **wörtlich** wie freigegeben in `BEDROOM_QUESTION_TEXT`
(Platzhalter = erstes Wort des Gastnamens) — nicht ändern ohne neue Freigabe.
- Sprache: Englisch, wenn der Portal-Hinweis „Sprache des Gastes: <xx>“ mit xx ≠ de enthält, sonst Deutsch.
- Einmal je Buchung: `Booking.bedroomQuestionSentAt` wird vor dem Senden atomar gesetzt; lehnt Smoobu mit Status ab,
  wird es zurückgesetzt (nächster Lauf versucht erneut), bei unklarem Netzfehler bleibt es gesetzt (lieber nicht doppelt).
- Läuft in `runAutoSync` (App-Takt), nicht zwischen 21 und 7 Uhr Wien. Audit `guest.message.sent` mit
  `zweck: "schlafzimmer_frage"`, Sprache, Zeichenzahl — nie der Text.
- Michèle Podkowa (`cmsws2o2u001j2e0f89k4fwaa`) wurde am 31.10.2026 von Hand gefragt → per Migration als gesendet markiert.
- Antworten („lieber getrennt“, „separate bedrooms“) erkennt die Sonderwunsch-Erkennung als Hinweis-Vorschlag.
- Tests: `tests/schlafzimmer-frage.test.ts`.

### Hundebetreuung Fröhliche Pfoten (`src/lib/dog-care-message.ts`)
Entscheidung Mathias 11.11.2026: Gäste mit Hund bekommen 14 Tage vor Anreise EINMAL einen Hinweis auf Fröhliche Pfoten
(Hundebetreuung, www.froehliche-pfoten-allgaeu.de). Smoobu kann nicht nach Hund filtern, deshalb schickt die App
(`sendGuestMessage`, 9–21 Uhr Wien, `Booking.dogCareMessageSentAt` atomar, Smoobu-Ablehnung → zurückgesetzt).
- Regelmäßige Hundeprüfung: `scanUpcomingForDogs` prüft alle 2 h (`Organization.petScanAt`) Portalnotiz + Gästechat der
  bestätigten Buchungen der nächsten 60 Tage ohne Hund (höchstens 25 je Lauf) über `scanBookingForDogs`; Hand-Eingaben bleiben.
- Text DE wörtlich wie freigegeben (Winter Nov–März, Sommer Apr–Okt nach Anreisemonat). Englische Fassung und
  Kurzfrist-Fassung (unter 12 Tage, „in zwei Wochen“ stimmt nicht) warten auf Freigabe (`DOG_CARE_*_FREIGEGEBEN`).
- Läuft in `runAutoSync`. Audit `guest.message.sent` mit `zweck: "hundebetreuung"`, nie der Text. Tests: `tests/hundebetreuung.test.ts`.

### Bewertungsanfrage (`src/lib/review-request.ts`)
Entscheidung Mathias 31.10.2026: Gäste, die schon bewertet haben, bekommen keine Bewertungsanfrage mehr. Statt
Smoobu-Vorlage 6 (Abreise + 2 Tage, 8:00, an alle) schickt die App die Anfrage selbst über `sendGuestMessage`.
- **Schalter:** nur mit `REVIEW_REQUEST_ENABLED=true` (Vorgabe aus). Erst einschalten, wenn Vorlage 6 in Smoobu
  abgeschaltet ist — sonst bekommen Gäste zwei Nachrichten. Optional `REVIEW_REQUEST_FROM=JJJJ-MM-TT` (Tag des
  Umstiegs): ältere Abreisen werden nicht nachgeholt, weil Smoobu sie schon angeschrieben hat.
- **Fällig:** bestätigt, mit `smoobuId`, kein Block-Kanal, Abreise vor 2 Tagen (Kalendertag Wien), ab 8:00 bis 21:00 Wien;
  verpasste Fälle bis Abreise vor 7 Tagen werden nachgeholt, älter nie.
- **Airbnb:** vorher Postfach info@vils17.at prüfen (Kopfdaten über Sequenznummern, kein SEARCH, nichts als gelesen
  markiert; alle Ordner außer Gesendet/Entwürfe/Spam). Mail von `automated@airbnb.com` seit Anreise, Betreff mit dem
  Vornamen und „hat eine …-Sterne-Bewertung hinterlassen“ / „hat dir eine Bewertung geschrieben“ (auch „left a … review“ /
  „wrote you a review“) → keine Anfrage, `reviewRequestSkippedAt` + `reviewRequestSkipReason`. „wartet auf deine Bewertung“
  ist kein Signal. Postfach nicht eingerichtet/erreichbar → in diesem Lauf nichts senden (nicht blind).
- **Booking.com / Direkt:** keine Anfrage (Entscheidung Mathias 31.10.2026): ohne Signal „schon bewertet“ lieber gar nicht
  fragen als doppelt; Booking.com lädt selbst zur Bewertung ein.
- Texte DE/EN **wörtlich** in `REVIEW_REQUEST_TEXT` (Platzhalter Vorname, Kanal); Direktbuchung: Satz ohne Kanal
  („… über eine kurze Bewertung freuen.“). Sprache wie bei der Schlafzimmer-Frage. Nicht ändern ohne neue Freigabe.
- Einmal je Buchung: `Booking.reviewRequestSentAt` atomar vor dem Senden; Smoobu-Ablehnung mit Status → zurückgesetzt,
  unklarer Netzfehler → bleibt gesetzt. Läuft in `runAutoSync` (App-Takt). Audit `guest.message.sent`
  (`zweck: "bewertungsanfrage"`) bzw. `guest.review_request.skipped` — nie Text, Namen oder Adressen.
- Tests: `tests/bewertungsanfrage.test.ts`.

### Dashboard „Zu erledigen“ (`src/lib/todo.ts`, `AdminOverview`)
Entscheidung Mathias 31.10.2026 — Übersicht für ADMIN und MANAGER (Verwaltung, Mathias' Mutter), ruhig und klar:
- **Oben EINE Karte „Zu erledigen“** (`loadTodos`), eine Zeile je Punkt, Tipp öffnet den Punkt, sortiert nach
  Farbe (rot → bernstein → neutral), dann Termin, dann Art (`sortTodos`). Punkte: Absagen (rot), Reinigung ohne
  Reinigungskraft (14 Tage; rot ≤ 3 Tage), Wäsche bestellen (rot bei Engpass ≤ 3 Tage; ohne Zählung neutral
  „Bestand erfassen“), Gästezahl unbekannt (rot ≤ 7 Tage), offene Mängel (Schaden/Abfluss bernstein, Einkauf neutral,
  📷 bei Foto), Hinweise bestätigen (→ `/messages#hinweise`), unbeantwortete Gästechats (Smoobu, Zeitbudget
  `CHAT_CHECK_BUDGET_MS`; sonst Hinweis „konnten nicht geprüft werden“), Hundegebühren (anfordern bernstein,
  angefordert neutral). Leer → „✓ Alles erledigt“. Die Karte lädt per `Suspense`, der Rest erscheint sofort.
- **Darunter „Diese Woche“** (`loadWeek`, heute + 6 Tage): Abreisen, Anreisen, Reinigung mit Reinigungskraft und ⭐.
- Entfernt: StatsCards, WarningBanner, AbsagenBanner, GuestCountBanner, LaundryStockHint, WeekStrip,
  UpcomingBookings, CleaningToday. Sync-Stand (`SyncButton`) bleibt. Keine Finanzzahlen auf dem Dashboard.
- Navigation: „Mängel“ steht in der mobilen Hauptleiste (nicht mehr unter „Mehr“).
- Tests: `tests/zu-erledigen.test.ts`.
- **Neuer dunkler Stil** (Entscheidung Mathias 01.11.2026, erst Admin, am selben Tag für alle Rollen — nur Optik, keine
  Funktion geändert): Rahmen `#04100F` mit Petrol-Leuchten (Layout, Login, OAuth, Topbar, Leisten, Manifest), Karten als
  dunkles Glas (Weiß 5,5 %, Rand 0,5 px Weiß 14 %), Dialoge `#071A18`. Übersicht für Admin und Verwaltung aus
  `src/components/dashboard/admin/AdminOverview.tsx`: Begrüßung, Sync-Stand, „Zu erledigen“ mit Knopf je Zeile
  (`todoAction`, `splitTodoLabel`), **Belegung des Monats** (`src/lib/occupancy.ts`, Anreisetag belegt, Abreisetag frei),
  „Diese Woche“ mit Saugroboter bei Abreise und unbestätigter Gästezahl. Petrol bleibt Leitfarbe.
  Tests: `tests/admin-uebersicht.test.ts`.

### Stammgast-Funnel (`src/lib/regular-guests.ts`, `website/stammgast/`)
Entscheidung Mathias 31.10.2026: Gäste scannen den QR-Code in der gedruckten Gästemappe, landen auf
**vils17.at/stammgast/** und tragen sich freiwillig in eine eigene Stammgast-Liste ein (unabhängig von Airbnb/Booking).
Rechtsgrundlage ist die Einwilligung (Art. 6 Abs. 1 lit. a DSGVO; Werbung per E-Mail/WhatsApp § 174 TKG 2021).
- Modell `RegularGuest`: Einwilligung **je Kanal getrennt** (`consentEmail`, `consentWhatsapp`), `consentText` = genau der
  angehakte, sichtbare Text, `consentAt`. Eindeutig je `organizationId + email` (klein geschrieben): erneute Eintragung
  aktualisiert und meldet wieder an, nie doppelt. Abmelden setzt `unsubscribedAt` (Zeile bleibt als Nachweis).
- Öffentlich: `POST /api/public/stammgast` (nicht in der Middleware), CORS nur `https://vils17.at` und
  `https://www.vils17.at` (OPTIONS beantwortet), Zod (Name 2–80, E-Mail, Telefon optional — Pflicht bei WhatsApp,
  mind. eine Einwilligung, `consentText` Pflicht), Honeypot `website` (gefüllt → 200 ohne Speichern),
  höchstens 5 Eintragungen je IP in 10 Min (im Speicher, je Instanz) → 429. Organisation: ENV `PUBLIC_ORG_SLUG`, sonst die erste.
- Abmelden: `GET /api/public/stammgast/abmelden?token=…` (`unsubscribeToken`, zufällig) → kurze HTML-Bestätigung.
  `unsubscribeUrl()` baut den Link — er gehört in jede Nachricht mit Angeboten.
- Push „⭐ Neuer Stammgast eingetragen“ an Admin/Verwaltung nur bei Neueintragung, **ohne** Namen/Kontaktdaten.
  Audit `regular_guest.signup` / `.updated` / `.unsubscribed` nur mit Kanal-Flags, nie mit Personendaten.
- MCP `stammgaeste` (messages:read, nur lesen, `limit`/`cursor`): aktive Stammgäste mit Einwilligungen und `abmelde_link`;
  abgemeldete nur mit `abgemeldete: true`. Kein Anlegen/Löschen über MCP.
- Website: `website/stammgast/index.html` (noindex, nicht in der Sitemap, kein Tracking) sendet per fetch an
  `https://vils17-kalender.onrender.com/api/public/stammgast`; Datenschutzerklärung Abschnitt „Stammgast-Liste“ (`#stammgast`).
- Tests: `tests/stammgast.test.ts`.

### Feriengast-Assistent Theo (`src/lib/mcp/tools/gast.ts`, Scope `gast:read`)
Entscheidung Mathias 09.11.2026: Gäste schreiben Theo per WhatsApp direkt an. Der Theo-Dienst (Mac) nutzt ein eigenes
Token nur mit `gast:read` (Migration `20261109233000_theo_feriengast_token`, nur Hash im Repo; widerrufbar unter
Einstellungen → Schnittstelle).
- `gast_verfuegbarkeit`: frei/belegt je Wohnung, ohne Namen und Preise (höchstens 400 Tage).
- `gast_buchung`: eigene Buchung über Telefonnummer (letzte 9 Ziffern) oder Name + Anreise + (Smoobu-Nummer oder
  E-Mail); Name + Anreise allein reicht nicht. Nur bestätigte Buchungen bis 14 Tage nach Abreise. Ohne Preis/Kontaktdaten.
- Die Telefonnummer setzt der Dienst aus dem WhatsApp-Absender, nie aus dem Text des Gastes.
- Audit: `telefon`, `name`, `email`, `buchungsnummer` werden als „[Text]“ protokolliert. Tests: `tests/gast.test.ts`.

### Website-Besuchermessung (`src/lib/website-analytics.ts`, `src/lib/website-stats.ts`, Seite `/website`)
Entscheidung Mathias 06.11.2026: auf vils17.at messen, woher Besucher kommen, wie lange sie bleiben, was sie ansehen
und ob sie buchen wollen — **ohne Cookie-Banner** (DSGVO + § 165 Abs. 3 TKG 2021), Rechtsgrundlage Art. 6 Abs. 1 lit. f.
```
website/assets/m.js                  Messskript (< 3 KB, defer, in allen Seiten), sendet per sendBeacon (text/plain)
src/app/api/public/besuch/route.ts   POST/OPTIONS, CORS nur vils17.at + www, 4 KB, Rate-Limit je IP, immer ohne Rumpf
src/lib/website-analytics.ts         Zod-Schema, Bots, DNT/GPC, Tagessalz + Hash, Speichern, Aufräumen
src/lib/website-stats.ts             Kennzahlen + Trichter (gemeinsam für Seite und MCP)
src/components/website/WebsiteStatsView.tsx   Seite „Website“ (ADMIN + MANAGER), Zeitraum ?tage=7|30|90
src/lib/mcp/tools/website.ts         MCP `website_statistik` (bookings:read — keine Geldbeträge, keine Personendaten)
```
Regeln:
- **Nichts auf dem Gerät:** keine Cookies, kein localStorage/sessionStorage, kein Fingerprinting, keine Drittanbieter.
  Seitenaufruf-ID (`pid`) nur im Arbeitsspeicher des Skripts.
- **Besucher-Kennung** = sha256(Tagessalz | Organisation | IP | User-Agent), gekürzt. Salz zufällig je Kalendertag (Wien) in
  `WebsiteSalt`, ältere Salze werden gelöscht. **IP und User-Agent nie speichern, nie loggen** (auch nicht im Audit).
  Ein „Besuch“ = Kennung + Tag; wer an zwei Tagen kommt, zählt zweimal.
- DNT/GPC: das Skript sendet nichts; der Server verwirft zusätzlich bei `DNT: 1` / `Sec-GPC: 1`. Bots (UA-Muster, leerer UA) → 204 ohne Speichern.
- Gespeichert je Seitenaufruf (`WebsiteVisit`): Pfad, Herkunft nur als Domain (`referrerSource`, „intern“ bei vils17.at,
  null = direkt), utm_source/medium/campaign, Hauptsprache, Gerätetyp, Land nur aus Proxy-Header (Render liefert keinen),
  aktive Zeit bei sichtbarem Tab und maximale Scrolltiefe (größter Wert gilt).
- Ereignisse (`WebsiteEvent`): `buchen_klick` (Smoobu-Link, apartmentId 2943886 = Penthouse, 3443356 = Lodge),
  `buchungsmaske` (Tipp ins Smoobu-iframe, erkannt über window blur), `abschnitt` (Elemente mit `data-m="…"` kreuzen die
  Bildschirmmitte), `kontakt` (tel/mailto/WhatsApp), `stammgast` (`window.v17m("stammgast")` nach erfolgreicher Eintragung).
  Einmal-Ereignisse je Seitenaufruf über `dedupeKey`. Neue Abschnitte: `data-m` setzen und Bezeichnung in `ABSCHNITT_LABEL`.
- Trichter: Besuch → Wohnungsseite → Buchungsmaske gesehen → „Jetzt buchen“ geklickt/Maske benutzt; jede Stufe setzt die vorige voraus.
- Aufbewahrung **13 Monate**: `cleanupWebsiteData` im App-Takt (höchstens einmal pro Stunde, idempotent).
- Datenschutzerklärung `website/datenschutz/#reichweite` bei Änderungen mitziehen.
- Tests: `tests/website-besuch.test.ts`.

### Wäsche-Adapter (`src/lib/laundry.ts`)
```typescript
interface LaundryAdapter {
  order(params: LaundryOrderParams): Promise<LaundryOrderResult>
}
// Phase 1: MockAdapter (loggt nur, setzt Status)
// Phase 2: EchtAdapter (ruft Lieferanten-API auf)
```

---

## Deployment auf Render

1. Repository mit Render verbinden
2. `render.yaml` liegt im Root → Render erkennt automatisch Web Service + Cron
3. Umgebungsvariablen im Render Dashboard setzen (nicht in render.yaml!)
4. Supabase Connection String als `DATABASE_URL` und `DIRECT_URL` eintragen
5. Erster Deploy: `npx prisma migrate deploy` läuft automatisch beim Start

### Nach jedem Push
- Render deployt automatisch (main branch oder konfigurierter branch)
- Prisma Migrationen laufen beim Serverstart (`startCommand` in render.yaml)

---

## Rollen & Berechtigungen

| Route | ADMIN | MANAGER | CLEANER |
|---|---|---|---|
| `/dashboard` | ✅ | ✅ | ❌ → `/my-jobs` |
| `/calendar` | ✅ | ✅ | ❌ |
| `/bookings` | ✅ | ✅ | ❌ |
| `/cleaners` | ✅ | ✅ | ❌ |
| `/settings` | ✅ | ❌ | ❌ |
| `/website` | ✅ | ✅ | ❌ |
| `/my-jobs` | ✅ | ✅ | ✅ |
| `/billing` | ✅ | ✅ | ✅ (nur eigene Jobs) |
| `/api/bookings/sync` | ✅ | ✅ | ❌ |
| `/api/bookings/[id]/assign` | ✅ | ✅ | ❌ |
| `/api/bookings/[id]/laundry` | ✅ | ✅ | ❌ |
| `/api/bookings/[id]/cleaning-status` | ✅ | ✅ | ❌ |
| `/api/users` (Benutzerverwaltung) | ✅ | ❌ | ❌ |

---

## Wäsche-API Integration (Phase 2)

Sobald der Lieferant eine API bereitstellt:

1. `LAUNDRY_API_ENABLED=true` in `.env`
2. `LAUNDRY_API_URL` und `LAUNDRY_API_KEY` eintragen
3. `src/lib/laundry.ts` – `RealLaundryAdapter` implementieren:
   ```typescript
   async order(params) {
     const res = await fetch(`${process.env.LAUNDRY_API_URL}/orders`, {
       method: 'POST',
       headers: { 'Authorization': `Bearer ${process.env.LAUNDRY_API_KEY}` },
       body: JSON.stringify({ quantity: params.quantity, date: params.date })
     })
     return await res.json()
   }
   ```
4. Webhook-Endpunkt des Lieferanten eintragen: `POST /api/laundry/webhook`

---

## SaaS Roadmap

- [ ] Onboarding-Flow: neue Organization anlegen
- [ ] Stripe Billing: FREE / BASIC / PRO Pläne
- [ ] Supabase RLS als zweite Sicherheitsebene
- [ ] Channel Manager: weitere Adapter (Booking.com, Airbnb) → siehe `src/lib/channel-manager/`
- [ ] Public REST API für externe Integrationen
- [ ] Whitelabel-Option
- [ ] Mobile App (React Native / Expo)

---

## Marktplatz-Konzept (Turnio — Phase 2+)

### Vision
Regionale Plattform die drei Seiten verbindet:
1. **Vermieter** — organisieren Reinigung + Wäsche automatisch
2. **Reinigungsfirmen/-personen** — bekommen planbare Aufträge
3. **Wäscherei** — bekommt automatisierte Bestellungen, mehr Volumen

Startregion: **Allgäu + Außerfern/Reutte** (Füssen als Wäscherei-Standort verbindet beide Seiten der Grenze natürlich)

### Erlösmodell
- **2,5% Provision** pro vermittelter Reinigung (zahlt der Vermieter)
- **2,5% Provision** pro Wäschebestellung über die Plattform (oder 5€/Monat Flatrate für Vermieter)
- Reiniger zahlen nichts — sie sind die knappe Ressource, nicht die Vermieter

### Wäscherei-Integration
- Wäscherei in Füssen: modern, RFID-Tracking in Textilien, eigene App
- **Phase 1**: API-Anbindung anstreben (direkt fragen)
- **Phase 2 Fallback**: Browser Use (automatisierter Bot auf deren Web-Portal) als Übergangslösung bis API verfügbar
- Wäscherei profitiert: mehr automatisierte Bestellungen, kein Telefonat
- Wäscherei als Vertriebskanal: ihre bestehenden Kunden = potenzielle Vermieter-Leads

### Reinigungslogik — Stammreiniger-Modell (nachhaltig)
**Erstbuchung:**
- Neue Buchung geht als Anfrage raus an alle verfügbaren Reiniger in der Region
- First come first serve — wer zuerst zusagt bekommt den Auftrag

**Ab 2. Buchung:**
- System fragt Vermieter automatisch: "Möchtest du [Name] als Stammreiniger für diese Wohnung festlegen?"
- Bei Ja: alle künftigen Buchungen gehen direkt nur an diesen Reiniger (mit z.B. 4h Bestätigungsfrist)
- Bei Nicht-Bestätigung innerhalb der Frist: automatisch zurück in den Pool

**Vorteile Stammmodell:**
- Reiniger kennt die Wohnung → weniger Fehler, kein Briefing
- Vermieter hat Planungssicherheit
- Plattform wird sticky — beide Seiten wollen nicht wechseln
- Provision läuft automatisch ohne aktive Vermittlung

### Preislogik
- Preis wird **einmalig zwischen Vermieter und Reiniger vereinbart** und in der App hinterlegt
- Kein öffentliches Preisranking — kein Preisdruck auf Reiniger
- Nur Vermieter + Reiniger sehen den vereinbarten Preis (+ Plattform für Provision)
- Technisch: `preferredCleanerId` + `cleaningPrice` am Apartment hinterlegt

### Bewertungsstrategie
**Phase 1 — Daten sammeln, nichts anzeigen:**
- Nach jeder Reinigung: Vermieter bewertet Reiniger intern (gut/okay/Problem)
- Nach jeder Reinigung: Reiniger bewertet Vermieter intern (fair/okay/schwierig)
- Nichts ist öffentlich sichtbar
- Plattform sieht alle Daten → kann manuell eingreifen bei Problemen

**Intern getrackte Signale (besser als Sterne):**
- Bestätigungsrate des Reinigers
- Stammreiniger-Wahlrate (bester Qualitätsindikator)
- Absagenrate (kurzfristig?)
- Reaktionszeit auf neue Anfragen
- Vermieter: Stornierungsrate, Kommunikationsqualität (laut Reiniger)

**Phase 2 (wenn Plattform groß genug):**
- Gegenseitige Bewertungen sichtbar machen (wie Airbnb)
- Vermieter sieht Reiniger-Score, Reiniger sieht Vermieter-Score
- Erst ab ausreichend Datenpunkten sinnvoll — kleine Gemeinschaft = persönliche Konflikte vermeiden

**Philosophie:** Reiniger sind die knappe Ressource. Gute Reiniger müssen faire Vermieter finden können. Deshalb bewerten beide Seiten.

## Aktueller Stand (Stand: 21.06.2026)

### Erledigt ✅
- Smoobu Sync funktioniert (Buchungen + Apartments automatisch importiert)
- Smoobu Webhook eingerichtet (Echtzeit-Updates bei neuer Buchung)
- Cron-Job alle 15 Min (render.yaml)
- Channel Manager Adapter Pattern (`src/lib/channel-manager/`)
- Dashboard: seit 31.10.2026 „Zu erledigen“ + „Diese Woche“ (siehe oben)
- Kalender: durchgehende Buchungsbalken mit Farbwechsel, getrennte/gemeinsame Ansicht
- Einstellungen-Seite: Apartment-Name, Farbe, löschen; Kalenderansicht konfigurieren
- CleaningAssignment wird automatisch bei jedem neuen Import erstellt
- **Buchungsdetail** vollständig gebaut:
  - Gast-Info (Name, Kontakt, Check-in/out, Zeiten, Kanal)
  - Haustiere (`petCount`) manuell pflegbar
  - Reinigung: Reiniger zuweisen (Dialog), Selbstreinigung, Notizen, Als erledigt markieren
  - Wäsche: Mengenberechnung (Betten/Handtücher/Küche), Status-Toggle, Bestellung, Notizen
- **E-Mail-Benachrichtigungen** implementiert (`src/lib/mail.ts`):
  - Nodemailer/SMTP, DE + EN Vorlagen
  - Wird ausgelöst beim Zuweisen eines Reinigers (`/api/bookings/[id]/assign`)
- **WhatsApp-Benachrichtigungen** implementiert (`src/lib/whatsapp.ts`):
  - Twilio, aktivierbar per `TWILIO_ENABLED=true`
  - Wird ausgelöst beim Zuweisen eines Reinigers
- **MANAGER-Rolle** vollständig implementiert:
  - Middleware blockiert `/settings`
  - Alle relevanten API-Endpunkte erlauben ADMIN + MANAGER
  - Topbar zeigt "Verwaltung"-Badge
- **Passwort ändern**: User kann eigenes Passwort in Einstellungen ändern
- **Benutzerverwaltung**: Admin legt User an (ADMIN / MANAGER / CLEANER), bearbeiten, löschen
- Buchungsübersicht nach Monat segmentiert
- Portal-Icon (Airbnb/Booking.com) und Gästezahl in Buchungskarten
- Dunkles Theme mit Petrol und Glas (seit 01.11.2026, vorher helles Petrol)
- **Sicherheits-Fixes:**
  - Smoobu Webhook schlägt jetzt CLOSED fehl (kein Secret = kein Zugang)
  - `timingSafeEqual` Crash bei unterschiedlichen Signaturlängen behoben
  - Push-DELETE Endpoint validiert mit Zod
  - Absage-Dialog: Non-Null-Assertion-Crash behoben
- **Push-Benachrichtigungen** (`src/components/push/`):
  - `PushToggle` in der Topbar (Bell/BellOff Icon)
  - `PushSubscriber` abonniert beim ersten Login automatisch
  - Backend: `POST/DELETE /api/push/subscribe`, `GET /api/push/vapid-public-key`
- **Reiniger-Abrechnung** (`/billing` für CLEANER-Rolle):
  - `CleanerBillingView`: eigene erledigte Jobs gruppiert nach Monat
  - 3 Karten: Gesamt / Ausstehend / Ausgezahlt
  - In Sidebar + Mobile-Nav sichtbar
- **Sync: Catch-up-Logik** (`src/lib/sync.ts`):
  - UNASSIGNED zukünftige Jobs ohne cleanerId werden beim Sync automatisch dem Hauptreiniger (isPrimary=true) zugewiesen
- **Reiniger-Ansichten verbessert:**
  - Reinigername in der Geplant-Liste immer sichtbar (auch Mobile)
  - "Nächste Anreise" entfernt (war immer Abreisedatum des aktuellen Gastes, semantisch falsch)
  - **Anreise-Personenzahl** (`nextGuestCount`): Liste, Dashboard-Karten und Kalender zeigen die Anzahl der anreisenden Gäste (nicht der abreisenden) — Reiniger weiß wie viele Betten/Handtücher vorzubereiten sind
  - Kalender-Tageskürzel korrigiert: Mo/Di/Mi/Do/Fr/Sa/So
  - Abmelden-Button zeigt Text auf Mobile

### Bekannte offene Punkte
- "Wohnung 1" und "Wohnung 2" (Platzhalter) in Einstellungen manuell löschen, falls noch vorhanden
- E-Mail/WhatsApp: SMTP + Twilio Credentials noch nicht in Render konfiguriert
- Benutzer deaktivieren (ohne löschen): Backend-Feld `active` vorhanden, UI-Toggle fehlt noch
- **VAPID-Keys für Push-Benachrichtigungen** noch nicht in Render eingetragen:
  ```bash
  npx web-push generate-vapid-keys
  ```
  Dann in Render → Environment: `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_MAILTO`

## Geplante Features (später)

### Saugroboter (Dreame) — umgesetzt (`src/lib/dreame.ts`, `src/lib/dreame-runner.ts`)
Entscheidung Mathias 31.10.2026: Start **um 10:00 Uhr am Abreisetag** (Check-out-Zeit), egal wann
die Gäste tatsächlich gehen. Roboter steht nur im **Penthouse** (`Apartment.dreameEnabled`, Schalter
in Einstellungen → Unterkunft).
- `runDreame` ist idempotent: ab 10:00 einmal starten (`dreameStartedAt`), danach Status prüfen →
  fertig (`dreameDoneAt`, Zustand siid 2/piid 1 = 2/6/13) bzw. Warnung bei Startfehler, Störung (Fehlercode siid 2/piid 2 > 0), > 3 h Laufzeit oder fehlenden
  Zugangsdaten — je Auftrag nur einmal (`dreameWarnedAt`). Push an Admin/Verwaltung + Audit.
- Auslöser: **App-Takt** (`src/lib/app-takt.ts`, gestartet in `src/instrumentation.ts`): der dauerhaft laufende
  Render-Dienst stößt sich alle 5 Min selbst an (runAutoSync + Saugroboter) — keine extra Cron-Dienste nötig
  (Render-Crons kosten je ≥ 1 $/Monat und waren nie angelegt). Zusätzlich `POST /api/cron/dreame` und `runAutoSync`.
  Abschalten mit `APP_TAKT=off`.
  `/api/cron/dreame-start` und `-status` leiten dorthin weiter.
- ENV: `DREAME_EMAIL`, `DREAME_PASSWORD`, optional `DREAME_DEVICE_ID`. Dreame-Cloud ist inoffiziell
  (nachgebaut) — kann sich ohne Vorwarnung ändern; dann kommt eine Warnung, nichts geht kaputt.
  Format abgeglichen mit TA2k/ioBroker.dreame am 15.11.2026 (Fix 401): Passwort-MD5 klein, `authorization` immer Basic,
  Token in `dreame-auth: bearer …`, Geräteliste per POST (`data.page.records`), Befehle als `{did,id,data:{method,params}}`,
  Antwort nur mit `code: 0` gültig.
- Tests: `tests/dreame.test.ts`.

### Reinigungsstatistik
- Welche Reinigungskraft wie oft im Einsatz
- Kosten pro Einsatz (Stundensatz oder Pauschale am Reiniger hinterlegen)
- Export für Buchhaltung (CSV/PDF)

### Wäschestatistik
- Bestellte Mengen pro Monat/Jahr
- Kosten (Preis pro Einheit am Lieferanten hinterlegen)

### Steuer-Export
- Buchungsliste mit Gast, Datum, Nächte, Kanal, Umsatz
- PDF + CSV Export für Steuerbüro
- Jahresübersicht pro Wohnung (Neon/Supabase hat alle Daten – nie löschen!)

---

## Code-Konventionen

- TypeScript strict mode
- Alle API-Endpunkte validieren mit **Zod**
- Alle DB-Abfragen filtern nach `organizationId` (niemals vergessen!)
- Audit-Log für alle sicherheitsrelevanten Aktionen via `src/lib/audit.ts`
- Keine Passwörter/Secrets im Code
- Fehler immer auf Deutsch in der UI anzeigen
