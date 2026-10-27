# Offline field collection — notes and ideas

Status: **ideas / not started** (opened 2026-10-27).

Operators and mechanics work out in the field, on job sites and in yards where signal is weak or missing. Bitácora should let them record everything they need without a connection, keep it safe on the phone, and send it on its own once they reach Wi‑Fi or a steadier connection.

## What already works offline

The QR reporter (`/m/{qr_token}`) is already built offline-first (Phases 4 and 5):

- Downtime (down / up), hour-meter readings with a photo, and fuel fills are saved to an IndexedDB queue first, then sent (`apps/web/src/lib/qr/queue.ts`, `idb.ts`).
- Each report carries a device-generated id, so sending one twice is harmless. The server stores both the phone's time and the time it arrived.
- A machine's reports go out in order. Temporary failures back off (5 s → 5 min). Final errors (bad PIN, too old…) wait for the person to fix them.
- The service worker (`apps/web/public/sw.js`) keeps the last copy of each machine page and its assets, so the page opens without signal (https only).
- Server rules already exist for late data: times ahead of the server are pulled back to now, reports older than 7 days are refused, and stale reports change nothing.

**Gaps:** everything behind login. Mechanics recording services and repairs, parts used, costs, the due list, the machine history: all of that is server-rendered dashboard pages that need a connection.

## Ideas

### 1. A general outbox for all field writes

Turn `queue.ts` from "QR reports" into a typed **outbox** of operations: `report.down`, `reading.create`, `service.create`, `repair.create`, `part.use`, `fuel.create`, `photo.attach`, and so on.

- Keep what already works: a device-generated id as the idempotency key, the device time plus the server receipt time, ordering per machine, and backoff.
- Add dependencies between operations: a repair can use a part and close a stop that were themselves created offline. Each operation can say which other operation ids it waits for, and the server accepts ids made on the device (UUIDs) so they don't need remapping.
- One server endpoint per kind, or one batch endpoint `/api/sync` that applies a list in order and returns a result for each one. A batch is better on a slow link: one round trip instead of many.

### 2. A "field pack": read data kept on the phone

Writing offline isn't enough. A mechanic also needs to *see* things: which machines are due, the service ladder, parts in stock, last readings, open stops.

- When the phone is on Wi‑Fi, download a compact snapshot for that person's org: machines, categories and service levels, open downtime, last readings, what's due soon or overdue, the parts catalogue with stock, and staff names.
- Keep it in IndexedDB with a `synced_at` time, and show "data from 3 h ago" in the UI.
- `packages/maintenance` is pure, so the phone can work out due / overdue itself from the pack and the operations still in the outbox. The numbers stay right before syncing.
- Later: delta sync with `updated_at > last_sync`, so the pack doesn't have to be downloaded whole each time.

### 3. An offline "Taller" (workshop) screen for mechanics

The full dashboard can't run offline as it stands (server components, Supabase queries per page). Instead, build a **small client-side screen** for the field, like the QR reporter: pick a machine, record a service or repair, use parts, add photos and notes, and see the due list. It reads from the field pack and writes to the outbox. Office screens (billing, contracts, costs) stay online-only.

### 4. Conflicts

Most field data is **append-only events** (a reading, a fuel fill, a service done at a given time), and two phones don't fight over those: both get recorded. The server stays the authority. Rules to decide:

- Overlapping downtime: keep the current rule (a stale report changes nothing) and show the person why.
- Stock: two mechanics offline could both use the last filter. Accept both, let stock go negative, and flag it in Atención. Don't block field work over a stock count.
- Edits to existing rows (rare in the field): send the version the phone last saw. If the row changed since, keep the server's version and put the phone's change in Atención for the office to settle.

### 5. Sign-in while offline

The QR reporter uses a PIN for each report. A logged-in screen has a different problem: the Supabase access token expires (about 1 h), and refreshing it needs a connection.

- Operations in the outbox must not depend on the token still being valid when they were *made*. Send them with whatever valid session there is at sync time, and have the server check the person and the org then.
- Or reuse the staff PIN model: a device registered to a person once online, then PIN-unlocked offline. Simpler for operators who share phones.
- Decide how long a phone may stay offline before it has to sign in again (7 days matches the current "too old" limit).

### 6. When and how to sync

- Try on `online`, on `visibilitychange` (app brought back), on a timer, and with a big "Enviar ahora" button. Phone "online" events lie often, so a failed try is normal and must cost nothing.
- **Background Sync API**: works on Chrome / Android, so the outbox drains even with the app closed. Safari / iOS doesn't support it, so on iPhones sync only happens while the app is open. Tell people to open the app when they get to Wi‑Fi.
- **Photos are the heavy part**: compress on the phone (already done for readings), send the data first and the photos after, and on mobile data optionally hold photos until Wi‑Fi. Browsers can't reliably tell Wi‑Fi from mobile data (the Network Information API is Chrome-only), so make it a setting: "fotos solo con Wi‑Fi".
- For big or many photos, use resumable uploads (Supabase Storage supports TUS) so a dropped connection doesn't restart the file.

### 7. Don't lose data on the phone

- Call `navigator.storage.persist()` so the browser doesn't clear the queue when storage runs low.
- **iOS risk**: Safari can delete a site's storage after about 7 days without the site being used, unless the app is **installed to the home screen**. Make "Agregar a inicio" part of onboarding for field staff, and show a warning when items have been waiting a long time.
- Show the pending count everywhere, and never let someone discard an unsent item without confirming.

### 8. Make it visible in the office

- Each device reports a heartbeat when it syncs: who, which phone, when it last synced, and how many items it still has waiting.
- Atención: "Carlos's phone hasn't synced in 2 days (5 pending)". The office then knows the data exists and isn't simply missing.
- Bills and missing-reading flags should allow for late field data. A "missing reading" may only be waiting on a phone.

### 9. Low-signal fallbacks we already have

- **WhatsApp field reports** (Phase 8 `field-reporter` agent): WhatsApp queues messages itself and sends them over very weak 2G. Even when the web app can't sync, an operator can send "la 320 se paró, manguera rota" or a photo of the dashboard, and the owner applies it from Atención.
- **SMS** (later idea): a short coded text such as `B 320 DOWN REP` to a gateway number. SMS gets through where data won't load. Costs money and needs a provider.

### 10. If the web app reaches its limits: a native wrapper

If iOS limits (no background sync, storage eviction) or Bluetooth needs become a real problem, wrap the same Next.js / React screens with **Capacitor**. That gives real background tasks, SQLite storage that isn't evicted, the native camera, and Bluetooth. Not needed for the first version, which can stay a PWA.

### 11. Phone-to-phone relay (later, inspired by Bitchat; see below)

On a large site, maybe one phone in the crew reaches signal (the foreman driving back to town). Store-and-forward between phones could carry everyone's queued items. Each item is already signed by its id and author, so a relay can't change it, and the server ignores duplicates. This needs Bluetooth from a native app (browsers can't advertise over Bluetooth, and iOS Safari has no Web Bluetooth at all). Interesting, but **not** a first-version feature.

## Research: Bitchat (Jack Dorsey)

The app is **Bitchat**, from Jack Dorsey (Twitter co-founder, Block CEO). He published it in July 2025 as a "weekend project".

- **What it is:** peer-to-peer chat over a **Bluetooth Low Energy mesh**. It needs no internet, no cell towers, no phone number, no email and no account. Phones within about 30 m connect, and messages hop phone to phone to reach farther (Dorsey cited about 300 m total range). Messages are end-to-end encrypted, disappear by default, and there are group "rooms".
- **Internet mode:** since v1.3.0, "location channels" keyed by geohash (neighbourhood / city / country) run over the **Nostr** protocol. That part does need internet. Bluetooth is the offline part.
- **Availability:** iOS (App Store) and Android (Google Play, Android 8.0+). Open source at [github.com/permissionlesstech/bitchat](https://github.com/permissionlesstech/bitchat).
- **Real-world use:** spread fast during internet shutdowns and protests (Nepal, Madagascar, Iran, Uganda, India). In October 2026 it reached #1 in France's App Store social category during protests and a telecom outage. It was pulled from the App Store in China in April 2026.
- **Caveats:** no independent security audit has been published. A researcher reported an authentication / impersonation flaw early on, and the Android repo warned against sensitive use. Bluetooth range is short. A mesh only works with enough phones running the app nearby.

**What it means for Bitácora:**

- Bitchat is a chat app. It has no API for other apps to send data through, so we can't plug Bitácora into it. Crews could still use it *as is* to talk ("the 320 is down, bring a hose") when there's no signal, but the data wouldn't reach Bitácora.
- The useful lesson is the **pattern**: store-and-forward plus relaying through nearby devices. Idea 11 above is that pattern applied to our outbox. Bitchat's code could be a reference for BLE mesh if we ever build it natively.
- Other options in the same space, worth a look if a site is truly remote:
  - **Meshtastic**: cheap LoRa radios (about US$30–40) that pair with a phone and reach kilometres, not metres. It's a better fit for big sites than Bluetooth, and there's an open API to bridge messages to a server.
  - **Briar**: Bluetooth / Wi‑Fi / Tor messaging, audited.
  - **Satellite texting** built into recent phones.

### Could we use the Bitchat protocol itself to carry Bitácora data?

Checked against the official [whitepaper](https://github.com/permissionlesstech/bitchat/blob/main/WHITEPAPER.md) and the versioned spec (v0.1.0, `spec/` in the repo).

**What fits:**

- The code is public domain, so we may reuse or fork it freely.
- It already has the "deliver later through someone else" machinery we'd want:
  - a sender outbox: 100 messages per peer, kept 24 h, up to 8 resends;
  - **couriers**: up to 3 nearby phones carry a sealed message, envelopes up to 16 KiB, kept 24 h;
  - up to 7 hops, deduplication by message id;
  - Noise encryption and Ed25519 signatures.
- Our entries are tiny. A reading or a repair is a few hundred bytes of JSON, so one fits easily in a courier envelope.

**What doesn't:**

1. **The web app can't do it.** A Bitchat phone acts as both Bluetooth central and peripheral and keeps scanning. Browsers can't advertise over Bluetooth, and iOS Safari has no Web Bluetooth at all. This needs a native app (Capacitor with Swift/Kotlin plugins). On iPhones, Bluetooth in the background is restricted, so the mesh works best with the app open.
2. **The Bitchat app won't carry our data.** It knows only its own message types (chat, files, voice) and has no API for other apps. Phones would relay our data only if they run *our* app speaking the protocol. In practice that means our own mesh built from the spec or a fork, not "use Bitchat".
3. **A mesh doesn't reach the server by itself.** Some phone or device in the chain still has to reach the internet and upload. Without a gateway, the data just moves around the site.
4. **Range and density.** About 30 m per hop, and it relies on many phones nearby. A site with 3–5 people and machines hundreds of metres apart rarely forms a working mesh.
5. **Photos.** Couriers carry text only (media relay is listed as future work), and files cap at 1 MiB. Reading photos would still wait for Wi‑Fi.
6. **Maturity.** The spec is v0.1.0 and still changing, and there's no independent security audit. A fork means following their changes, or living with a frozen copy.

**Where it could still pay off: a gateway on the service truck or at the yard gate.** A cheap Bluetooth + internet box (a Raspberry Pi, or a phone left plugged in) on the mechanics' truck or at the yard entrance would pick up queued entries from phones that pass nearby and upload them. That turns "the operator has to reach Wi‑Fi" into "the operator has to be near the truck". The truck's box can upload over its own modem, or later over satellite. For distance rather than proximity, **Meshtastic** (LoRa, kilometres per hop, ready-made gateway nodes and an open API) fits better than Bluetooth.

**Recommendation:** don't build on it yet.

1. Do the outbox and field pack first.
2. Measure in the field how long entries actually wait before they sync.
3. If waits are long, prototype the truck/yard gateway in the native wrapper. Reuse Bitchat's courier and fragment design, or Meshtastic if sites are spread out.

## Suggested order

1. **Harden what exists**: `storage.persist()`, home-screen install in onboarding, a pending-items indicator, device heartbeat and "last synced" in Atención, and offline Playwright tests (`context.setOffline(true)`).
2. **General outbox + `/api/sync` batch endpoint**, moving the QR reports onto it with no change in behaviour.
3. **Field pack** (read snapshot) and the offline **Taller** screen for services, repairs and parts.
4. **Photos**: Wi‑Fi-only setting and resumable uploads.
5. **Evaluate**: Capacitor wrapper, then a truck / yard gateway (Bitchat-style Bluetooth couriers or Meshtastic), only if field testing shows entries wait too long.

## Questions for Nestor

- Which sites have the worst signal, and for how long are crews out: hours, or several days?
- Which phones do operators and mechanics use: mostly Android or iPhone? Personal or company phones? Shared?
- What do mechanics most need to *see* in the field (due list, parts, machine history), and what do they need to *record*?
- Is there Wi‑Fi at the yard or office where phones could sync at the end of the day?
- Is 7 days long enough for the "too old" limit, or are there longer jobs away?
