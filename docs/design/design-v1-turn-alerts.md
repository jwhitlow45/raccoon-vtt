# raccoon-vtt v1: Turn alerts on a locked or backgrounded phone

Status: built. Designed and reviewed to consensus before the build. It adds a push service and a service worker, and amends design.md 14.5 ("No service worker in the MVP").

Read at main with OP_VERSION 70 and SNAPSHOT_VERSION 53. Decisions D-261128-220 to 239 and 260 to 282. The starting point is D-261127-050 and the Next list's item 4: "Web Push behind a server switch that is off by default, as ROOM_SOUND is, with a payload of only "Your turn" and the room name."

Two probes ran in a throwaway workspace. A Web Push encryption written with node:crypto alone produced RFC 8291 Appendix A's exact bytes, and a VAPID key derived from a 32-byte secret signed an ES256 token that verified. In Chrome, a worker at `/sw.js` registered under the app's exact Content-Security-Policy, showed "Your turn" from a dispatched push, the page closed it by its tag, and a missing chunk still failed with "Failed to fetch dynamically imported module", the text client/lib/chunkLoad.ts matches. No probe reached a live push service.

## 1. What a player sees

Today the "Your turn" pill, the Android vibration and the chime come only while the page runs. A phone that is locked, or showing another app, hears nothing, and the DM waits. With turn alerts on, the phone shows a system notification instead:

- Title **Your turn**, body the room's name ("Curse of Strahd"), with the app's icon. Nothing else from the room: no creature, no round, no map.
- A newer alert for the same room replaces the older one and buzzes again. Tapping it brings forward this device's page of that room, or opens the room in a new window. It never takes over a window showing something else.
- The notification goes away by itself when the player opens the room, or when the turn leaves them while a page of the room still runs in the background.

### Turning it on

Menu, This device, a new group **Turn alerts** after Sounds (D-261128-229). It holds one switch, **Alert me on my turn**, for every room this device plays in.

- Help: "When your turn comes and RaccoonVTT isn't on screen, this device shows "Your turn" and the room's name, even with the screen locked."
- The first tap asks the browser's own permission prompt. Granted, the switch turns on and the line under it reads "On for every room you play in on this device." On a computer it adds "On a computer, alerts come while the browser is running."
- While it turns on, the switch shows busy and takes no second tap. Past 200 ms the shared indicator shows with "Turning on…".
- The choice lives in the browser's own store (section 4.9), which the page opens as it loads. Until it is open the switch shows what this device last chose and takes no tap, and past 200 ms the shared indicator shows with "Loading…" (D-261129-453).
- If the store takes more than 5 s to open, or a save fails and it will not open again, the line reads "This page can't reach this browser's site data. Reload the page to turn alerts on." while the switch is off, and "This page can't reach this browser's site data. You can still turn alerts off. Reload the page to change anything else." while it is on (D-261129-466). The switch can still turn off, and cannot turn on until the store works again (D-261129-450, 452). Off, it reads as disabled but keeps focus (`aria-disabled`, D-261129-465).
- Where the browser keeps no site data, as some private windows do, the line reads "Turn alerts need this browser to keep site data for RaccoonVTT, which some private windows don't. Allow site data in the browser's settings, then reload the page." The switch stays off, unless a subscription made before still alerts, which it can turn off.
- Folded, the group reads "Off", "On", "Blocked", "Home Screen app only", "Not in this browser" or, where the browser keeps no site data, "Needs site data".
- In a room where this device is the DM, the help adds "As the DM you get no alerts here. They come in rooms where you play." (D-261128-233).
- The group shows only while the server sends turn alerts, as Animated maps shows only while the server takes videos (D-261128-232).

Refusals and failures, each on the line under the switch, in the warning color:

- Permission refused or blocked: "Notifications are blocked for RaccoonVTT on this device. Allow them in the browser's settings for this site, or on an iPhone in Settings, Notifications, RaccoonVTT. Then turn this on."
- No push in this browser (a private window, Brave with Google push off, an old browser): "This browser can't show alerts while RaccoonVTT is in the background. A private window can't either."
- A push service the server does not reach: "This browser's alert service isn't one this server reaches."
- Any other failure: "Turn alerts didn't turn on. Try again." The server not answering: "The server didn't answer. Try again."
- After the server's key changed and the browser would not renew without a tap: "Turn alerts stopped after a server change. Turn them on again."
- A tap the browser did not save: "This browser didn't save the change. Try again." The tap is never saved later on its own, so it cannot land after a newer choice in another tab (D-261129-453).

Turning it off unsubscribes this browser and sends DELETE for the room on screen. Rows in other rooms die at the push service's next 404 or 410. If the unsubscribe or a DELETE fails, the switch still reads off, and each later room open retries until both succeed (D-261128-268). Without the store, turning off unsubscribes and sends nothing, so every row dies at its 410, and the page keeps the Off until the store works again (D-261129-451, 452).

Leave room and Forget delete this device's row for that room. Where the browser could not save the Leave, Home says "Turn alerts for that room haven't stopped yet, because this browser couldn't save the change. They stop when the browser saves again." The page keeps the Leave and saves it, then sends the DELETE, at the next page load, action or few seconds when the store works (D-261129-451, 456).

### Each platform (D-261128-231)

- **iPhone and iPad.** Safari has no Web Push in a tab. Only the app added to the Home Screen gets alerts (iOS 16.4 and later). In Safari the switch is off and disabled, and the group says: "On an iPhone or iPad, alerts come only to the RaccoonVTT app on your Home Screen. In Safari, tap Share, then Add to Home Screen. Open the app, join the room there, and turn this on." The Home Screen app keeps its own sign-in, so the player joins inside it with the player link, as FEATURES "Rooms and joining" already says. Focus modes and the app's own notification settings in iOS still apply.
- **Android Chrome, Samsung Internet, Firefox.** Alerts work from the browser tab, installed or not. Battery saver can delay them, which `Urgency: high` works against.
- **Desktop Chrome, Edge, Firefox and Safari.** Alerts come while the browser is running, as a system notification.
- **The desktop app** (local mode). Players reach it over plain HTTP on the network, which is no secure context, so their browsers offer no service worker or push. The DM's own window gets no alerts anyway. Local mode refuses `TURN_ALERTS=1` at boot and `/api/config` answers none, so the group never shows.

### Phones, tablets, computers

The group is This device's usual fold: folded on a phone, held upright or sideways, and open from 900 px up. On a phone This device is the panel sheet, and the switch row is a 44 px target. Nothing else in the room changes: no toolbar button, no strip change, no prompt during play (D-261128-230).

## 2. Rules and other tools

No rule changes. SRD 5.2.1 "Playing the Game", "Combat Step by Step", has each combatant act in Initiative order, one turn at a time, which is what the alert follows: the turn passing to a creature the player answers for.

The browser VTTs we know of (Foundry VTT, Roll20, Owlbear Rodeo) signal a turn inside an open tab, and groups that want a ping outside it run a Discord bot. The idea taken here is only that: one short alert per turn, from the server, with nothing from the game in it.

## 3. Privacy and security

- **What a device receives.** A push reaches only devices that hold a current player grant of the member whose creature now acts. Its payload, encrypted for that device, is `{"v":1,"k":"turn","room":"K7QHMXA2","name":"Curse of Strahd"}`, padded to 512 bytes so the name's length does not show (D-261128-221). The worker writes "Your turn" itself.
- **No hidden state.** The server decides with the member's own projection rule: `activeRowShownTo` (shared/project.ts, the rule the reducer already uses for a player's Next) and token-first ownership, the rule of permissions.ts `ownsEntry` and the client's `facts.mine` (D-261128-269). So an alert fires where that member's own strip would show "Your turn", never for a hidden creature, one behind a blackout, or one on a scene the party is not on. Fog never hides a creature from the member who plays it, so it never stops that member's alert (D-261128-304). The 5 s grace and the rate limits are fixed numbers, so their timing tells nothing about the room.
- **What the push services learn** (Google, Mozilla, Apple, Microsoft). The server's address, the site's origin (the VAPID `sub`), the device's endpoint, an encrypted blob of fixed size, and when it was sent, so roughly when a player's turns come. Never the room's contents. The `Topic` header is an HMAC of the room id and that subscription's endpoint hash, so it is stable for one device and differs between devices: a push service cannot group a room's devices by it (D-261128-263). FEATURES and docs/self-hosting.md say what the services learn (D-261128-239).
- **Who can send.** Only the server, only on a turn change, only these fixed words. No route sends a push on request. A DM can cause alerts by pressing Next, bounded by the rate limits in section 5. A player's End Turn passes the turn on, as now.
- **The endpoint is untrusted input.** It must be `https:` on port 443, at most 1,024 characters, with no userinfo, on a host in the push list (D-261128-227). The server stores and sends the normalized `URL.href`. The keys must decode to a valid P-256 point (65 bytes) and a 16-byte secret: the route runs one ECDH and refuses a bad point. The list is checked again at send, and the strict squid port enforces it a third time.
- **Logs.** Never the endpoint, the keys, the token or the payload. A send logs the room id, the push service's host and the status. A test captures the log through a failing send and asserts that no endpoint or key text is in it.
- **A changed or leaked key** (D-261128-225). Changing `ROOM_SECRET_KEY` stops this server signing with the old VAPID key, but the push services keep accepting the old key for every subscription made under it until that browser unsubscribes. Deleting rows revokes nothing there. Each device revokes its old subscription at its next room open, since the page unsubscribes before it subscribes under the new key. A device never opened again stays reachable under the old key. With the old key and a database dump, an attacker can send those devices a notification titled "Your turn" with up to 80 characters of their choosing as its body, whose tap opens only a `/r/` room page on this site: a spoofed or spammed lock-screen line, nothing more. docs/self-hosting.md and docs/assurance-case.md say so, with the remedy: change the key, then each player opens the room once.

## 4. Model and code

### 4.1 Versions

No op step and no snapshot step: OP_VERSION stays 70 and SNAPSHOT_VERSION 53. Nothing enters room state, so nothing replays, projects or exports. The new table is a schema step in db/schema.sql, idempotent as the file requires. An older build ignores the table.

One new client message, `turnSeen`, is not an op (D-261128-236). Old pages never send it. A new page sends it on a socket only once a `/api/config` read that began after that socket opened has answered with turn alerts on. While that read is pending, or after it failed, the page drops `turnSeen` rather than queueing it (D-261128-265). So a page that reconnects to an older server, which would close the socket with 4003 on an unknown message and leave the page signed out, never sends one. A failed config read is never taken as off.

**Rollback.** The older build answers `/sw.js` with index.html, so the browser's update check fails and the installed worker stays. It is harmless: it has no fetch handler, and the older server sends no pushes. docs/self-hosting.md's update notes and docs/operations.md say so.

### 4.2 The table (db/schema.sql)

```sql
create table if not exists turn_alert_subscriptions (
  session_id uuid not null,
  room_id text not null,
  endpoint text not null,                -- the normalized URL.href
  endpoint_hash bytea not null,          -- sha256(endpoint)
  p256dh bytea not null,                 -- 65 bytes
  auth bytea not null,                   -- 16 bytes
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  ok_at timestamptz,
  failures int not null default 0,       -- 400 and 413 only, in a row
  vapid_key bytea not null,              -- sha256 of the VAPID public key offered at PUT, first 8 bytes
  denials int not null default 0,        -- 401 and 403 in a row
  denied_until timestamptz,              -- this row's own back-off
  primary key (session_id, room_id),
  unique (room_id, endpoint_hash),
  foreign key (session_id, room_id) references grants (session_id, room_id) on delete cascade
);
create index if not exists turn_alert_subscriptions_session_endpoint on turn_alert_subscriptions (session_id, endpoint_hash);
alter table turn_alert_subscriptions add column if not exists order_epoch text not null default '';
alter table turn_alert_subscriptions add column if not exists order_seq bigint not null default 0;
alter table turn_alert_subscriptions add column if not exists gen_epoch text not null default '';
alter table turn_alert_subscriptions add column if not exists gen_seq bigint not null default 0;
create table if not exists turn_alert_tombstones (
  session_id uuid not null,
  room_id text not null,
  order_epoch text not null,
  order_seq bigint not null,
  primary key (session_id, room_id),
  foreign key (session_id, room_id) references grants (session_id, room_id) on delete cascade
);
create table if not exists turn_alert_epochs (
  session_id uuid primary key references sessions on delete cascade,
  epoch text not null
);
```

One row per device and room (D-261128-224). The member is never stored: the send joins the grant and takes its member, so a kick, a removal, a device sign-out, a session's expiry and a room's deletion all delete the row through the grant. A changed player password leaves a stale grant until its next check, so the send also requires `g.role = 'player'`, `g.epoch = rooms.player_epoch` and a live `sessions` row with purpose `room`. A new endpoint for the same session and room replaces the row, and a known endpoint under another session moves to it, so a phone that rejoined as someone else never gets the old member's alerts. Every write that changes a row's endpoint or its `vapid_key`, this plain PUT included, clears `ok_at`, `denials`, `denied_until` and `failures` and stamps the current `vapid_key`, so a new endpoint, or a known one first offered under a new key, always starts unproven (D-261128-279, revised r4). Proof earned under an old key never survives a restamp: after a key change, a PUT that repeats a proven row's endpoint leaves the row unproven, and its 403 backs off only itself.

**Row revisions** (D-261128-281). A row's revision is its `session_id`, `room_id`, `endpoint_hash` and `vapid_key`. The sender keeps the revision it read at dispatch, and every outcome write names it: `update … where session_id = $1 and room_id = $2 and endpoint_hash = $3 and vapid_key = $4`, and the same for a 404 or 410 delete, as server/auth/grants.ts deletes a grant only at its epoch. So a late 201 or 410 for an endpoint since replaced changes nothing on the new row.

**Renewal across rooms** (D-261128-264, 275). One browser subscription serves every room the device plays in. A PUT may carry `replaces`, the old endpoint itself, which the server normalizes and hashes as it does a new one, then rewrites every row of this session holding that hash, in one transaction, whichever rooms they are in. A rewritten row starts unproven by the same rule. The page keeps its endpoint in its store (section 4.9) after each good PUT, so a room open that finds a different endpoint sends the old one. The worker's `pushsubscriptionchange` does the same through the session route in section 4.3.

**The order guard** (D-261129-431). A browser can have several tabs open, and a request can land long after it was sent. Without a guard the server would apply each PUT and DELETE in the order they arrive, so a closed tab's PUT that lands after another tab's Forget would bring back a row for a room the player left. So each room PUT and each DELETE carries an order, and the server applies only what is newer. An order is an epoch and a number. The page draws the number from a counter in its own browser store, the same store for every tab, so a later intent always holds a higher number. A row keeps the highest order that reached it in `order_epoch` and `order_seq`. Every PUT and DELETE for a room runs under the turn alerts' one advisory lock, so the server reads and writes orders in a single sequence. A request the guard refuses answers 204, as one it applied does, since the browser's newer request already holds. The one exception is a request from an older epoch, below.

**Epochs** (D-261129-432). A browser can lose its store, and its counter then starts over at 1. So the page makes a new epoch for each new store: 9 characters of zero-padded base36 milliseconds, the time the store was made, then random characters. Epochs therefore compare as text in the order their stores began. The server compares them by code unit in its own code, never by the database's collation, which could order them otherwise. `turn_alert_epochs` keeps only each session's highest epoch, and it goes with the session. A request under a higher epoch makes that epoch current and outranks every stored order, tombstone and gen of a lower one, whatever their numbers. A request under the current epoch compares by number. A request under a lower epoch changes nothing and answers `409 turn_alerts_epoch` with the session's current epoch, so the page learns the epoch it must start above. This is the guard's one refusal that does not answer as done. It matters when a request is still on the wire as the store is lost: its epoch may be one the server has never seen, and if the server took an unseen epoch as newest, that late request would take over and silence the live store. Only the order's epoch moves the session's. A row from before the guard holds epoch '', below every epoch a browser sends.

The clock only orders stores, so a store made after the device's clock stepped back can start below the store before it. Its first request then gets the 409, and it moves above the server's epoch and sends again. The one case this cannot mend is a request from the lost store still on the wire that lands after the new store's first: it sorts higher, so it takes over, and the room gets no alerts until the page next PUTs it, after a Leave and an open, a turning off and on, or a new endpoint. That needs the clock to step back by more than the time between the two stores' creation, and the old store's last request to be in flight across both (D-261129-439). It never brings back alerts the person turned off or left: a store IndexedDB made empty revokes any browser subscription it does not know before its first request of any kind, so a row the lost store's late request brings back is under a dead endpoint, which alerts nobody (D-261129-455). There is never a second store to take turns with: a page without the shared one changes no intent, sends no request and moves no epoch (D-261129-450).

**Tombstones.** When a DELETE applies, its row goes and a tombstone in `turn_alert_tombstones` keeps its order. A PUT is refused unless its order is above the tombstone's, and a PUT that passes removes the tombstone as it stores the row. So a session and room has a row or a tombstone, never both. A DELETE with no row still leaves a tombstone, which stops a PUT whose answer was lost and whose work lands after the Forget. A DELETE whose order equals the row's or the tombstone's is a replay, and a lower one changes nothing. A tombstone references the grant as a row does, so a kick, a removal, a sign-out, a session's expiry and a room's deletion all take it, and a DELETE with no grant leaves none. The hourly sweep also deletes tombstones whose grant is no longer a current player's on a live room session, so they stay bounded by the live grants. Tombstones live in their own table, so no send, cap, row sweep, renewal or endpoint move ever sees one: the member's 4, the room's 100 and the server's 50,000 count rows only.

**The endpoint's gen.** A tab can also send a PUT for an endpoint the browser has since replaced. So the page keeps a gen with its endpoint record, drawn from the same counter when it adopts an endpoint, and every room PUT carries it. A row takes the PUT's endpoint, keys and the offered key only when the PUT's gen is above its own (`gen_epoch`, `gen_seq`), and then stores that gen. A new row always takes them. A gen compares as an order does, on its own: a higher epoch is above, the same epoch compares by number, and a lower epoch is not above. So a new store's endpoint outranks. The page sends a PUT's order and gen under the same epoch, and a gen's epoch never moves the session's. An equal gen with the same endpoint is a retry and changes nothing, so its outcome columns stay. A PUT with a newer order and an older or equal gen raises the row's order and keeps its endpoint. The renewal across rooms and the move of this endpoint from another session's row run only when the row takes the endpoint. A renewal, from a room PUT or the worker, moves rows to the new endpoint and leaves their order and gen as they are. So a stale room PUT under the old endpoint, at the gen the row still holds, leaves the row on the endpoint the worker moved it to. Since a row takes a new key only with a higher gen, the page draws a new gen whenever it subscribes again, also when the browser hands back the same endpoint.

The rows are outside the storage quota, never in an export (exports read room state and assets), and so never travel with an import. Backups dump them like every table, and a restored row is as stale as its session. There is no age sweep: a session expires 180 days after its last use and takes its grants and rows with it. Rows under an old key stay too while their grant lives, since a renewal's `replaces` must find every enrolled room's row (D-261128-280).

Caps: 4 rows per member in a room, the oldest replaced by a fifth. 100 rows a room, then `409 turn_alerts_full`. 50,000 on the server, then `507 turn_alerts_full`.

### 4.3 Server by file

- **server/config.ts**: `TURN_ALERTS` ("0" or "1", default "0") and `turnAlertsOn(config)`, as `ROOM_SOUND`. `TURN_ALERTS=1` stops the boot unless `ROOM_SECRET_KEY` is set (never the development key) and the public origin is `https:` on a host other than localhost, 127.0.0.1 or ::1, since Apple refuses such a `sub` (D-261128-267). Local mode refuses `TURN_ALERTS=1`. `TURN_ALERTS_FAKE_PUSH`, a loopback `http:` origin for the tests' fake push service, stops the boot in production, and is the one exception to the key and origin rules.
- **server/push/vapid.ts** (new): the VAPID key pair derived from `ROOM_SECRET_KEY` with HKDF-SHA256 (salt "raccoon-vtt vapid", info "v1 <n>", the first n whose scalar is in range), a Topic key with info "topic v1", the public key in base64url for `/api/config`, and an ES256 token per push service origin, cached until an hour before it ends. The private key exists only as a KeyObject, never as text.
- **server/push/webPush.ts** (new): RFC 8291 `aes128gcm` and the request, under the rules in section 4.4 (D-261128-226). Headers: `Content-Encoding: aes128gcm`, `TTL: 600`, `Urgency: high`, `Topic` the first 22 base64url characters of HMAC-SHA256(topic key, room id, a 0x00 byte, endpoint hash), and `Authorization: vapid t=<token>, k=<key>` (D-261128-237). Real sends use undici `request()` through `egress.strict`, which follows no redirects, with `untilAborted` and a 10 s budget, never `fetch`. With `TURN_ALERTS_FAKE_PUSH`, sends go through a plain undici Agent of the sender's own to that loopback origin, keeping each endpoint's path.
- **shared/pushServices.ts** (new): the hosts `fcm.googleapis.com`, `updates.push.services.mozilla.com`, `web.push.apple.com` and any host ending `.notify.windows.com`, and `pushEndpointProblem(url)`.
- **server/push/store.ts** (new): upsert with `replaces`, the session-wide rewrite, delete, the member's live rows for a room, a row's live check, the outcome of a send, and the hourly sweep: rows whose grant is no longer a current player's, rows with 5 row failures in a row, and tombstones whose grant is no longer a current player's. Every outcome write and delete names the row's revision. The room PUT and the DELETE run the order guard, the epoch rule and the gen rule in section 4.2, under the same advisory lock as every write.
- **server/push/sender.ts** (new): section 4.6.
- **server/push/types.ts** (new): the contract in section 4.7.
- **server/http/turnAlerts.ts** (new):
  - `PUT /api/rooms/:id/turn-alerts` with `{endpoint, keys: {p256dh, auth}, replaces?, order: {epoch, seq}, gen: {epoch, seq}}`: needs a player grant (`403 not_a_player` for a DM, a display session is no session as everywhere), stores the current key's fingerprint, answers 204, or 400 with `push_endpoint_bad`, `push_service_unknown` or `push_keys_bad`. `order` is the order of the intent the PUT serves, and `gen` the gen of the endpoint it offers. Both are required. An epoch is 1 to 64 characters of `A-Z`, `a-z`, `0-9`, `_` and `-`, and a seq is a safe integer of at least 1, or the answer is `400 invalid_body`. A PUT the guard refuses answers 204, except one under an epoch below the session's, which answers `409` with `{ error: "turn_alerts_epoch", epoch }`, the session's current epoch.
  - `PUT /api/turn-alerts` with `{endpoint, keys, replaces}`, for the worker: rewrites only this session's rows that hold `replaces` and creates none, 204 whether any matched. It carries no order or gen, and leaves each row's as they are.
  - `DELETE /api/rooms/:id/turn-alerts` with `{order: {epoch, seq}}`, required, as a JSON body: 204 whether or not a row was there, and whether or not the guard applied it, except `409 turn_alerts_epoch` with the session's epoch for an order under a lower one, as for the PUT. A device with no session gets 204 before its body is read.
  - All three take the room cookie, the CSRF rule and JSON only, a bucket of 30 an hour per session, and answer `404 turn_alerts_off` while the switch is off, before the body is read.
- **server/http/rooms.ts**: `/api/config` gains `turnAlerts: { key: string } | null`.
- **server/http/static.ts**: `/sw.js` with `Cache-Control: no-cache`, so Cloudflare and the browser ask each time.
- **server/app.ts**: builds the sender when the switch is on, registers the routes, passes `turnAlerts` to the actors through `options.actor`, and closes the sender on close.
- **server/auth/playerSecret.ts** and **server/rooms/idKeys.ts**: comments only, each listing every use of `ROOM_SECRET_KEY` (player passwords, id keys, VAPID and Topic keys).
- **shared/apiErrors.ts**: the new codes, `turn_alerts_epoch` among them. **shared/protocol.ts**: `z.strictObject({ t: z.literal("turnSeen"), round: z.number().int().min(1).max(1_000_000), entry: id })` in `clientMessageSchema`.
- **server/rooms/ws.ts**: routes `turnSeen` to the actor. A display or a preview that sends it is closed by the existing rule ("a table display sends nothing").
- **shared/project.ts**: `ownsEntry(state, viewer, entry)` beside `ownsToken`, token first, then the character. permissions.ts's `ownsEntry` method calls it, so End Turn and alerts share one rule. The reducer's `ownsActiveRow` stays as it is, since stored ops replay by it.
- **shared/turnAlert.ts** (new): `turnMark(state)` (round and acting row) and `answersFor(state, env)`: for each player member who owns the acting row by `ownsEntry`, whether `activeRowShownTo` holds.
- **server/rooms/turnWatch.ts** (new) and **server/rooms/actor.ts**: section 4.5.

### 4.4 Crypto rules (D-261128-226)

All crypto comes from node:crypto, and these are the build's acceptance rules:

- Each message takes a fresh `randomBytes(16)` salt and a fresh ephemeral P-256 key. Only an internal function takes a given salt and key, and only webPush.test.ts calls it, for the RFC 8291 Appendix A vector. A test checks that two encryptions of one payload differ in salt, key and bytes.
- One record, RFC 8291's layout: the padded payload, the 0x02 delimiter and zeros to 512 bytes, then AES-128-GCM with its 16-byte tag. The header is the salt, `rs` 4096 as a 32-bit big-endian number, `idlen` 65, and the server's 65-byte uncompressed ephemeral key.
- The token's header is exactly `{"typ":"JWT","alg":"ES256"}`. Each part is base64url without padding. The claims are `aud` (the endpoint's origin), `exp` (12 hours ahead, under the 24 allowed) and `sub` (the public origin).
- ES256 signs with `dsaEncoding: "ieee-p1363"`, a 64-byte r and s, never Node's default DER.
- `k=` is the 65-byte uncompressed public key, the same text `/api/config` serves.
- vapid.test.ts verifies the token with WebCrypto's `subtle.verify` (ECDSA, SHA-256), asserts the signature is 64 bytes, and checks `k` against `/api/config`'s key. The fake push service decrypts with code of its own in the test, never webPush.ts.

### 4.5 When it fires (D-261128-222, 223, 261, 270)

After each live commit, beside `#armSoundTick`, the actor hands the committed state to its `TurnWatch`. Replay at load never reaches it. At load the watch reads the mark and each owner's answer and starts no timer, so a restart or a load mid-turn sends nothing.

1. **The turn.** The watch keeps a turn generation, a number that steps each time a commit changes the mark (round and acting row), a round wrap and a Previous included. A step drops every timer, every member's seen state and every cached `yours`, since they belonged to the old turn. Timers, seen state and each `still()` hold the generation they were made in, never the (round, entry) pair, which a Previous brings back (D-261128-270).
2. **The answer.** For each player member who owns the acting row, the watch computes `yours` with `answersFor` on every commit, and remembers it per member. This is one player context per owner, the work seatView already does for each player op, and it runs only while a started fight's acting row has a player owner. Recomputing every time covers each input `activeRowShownTo` reads: owners, `hidden`, the blackout, `playerSceneId`, the acting token's sight and scene.
3. **The alert.** A member whose `yours` goes from false or absent to true in this generation, and who has not seen it, gets a 5 s grace timer for this generation. This is the client's `turnAlert`: two rows in a row owned by one member (a character, then its companion) alert twice, and so do a lifted blackout and the party moving to the fight's scene.
4. **Seen.** A `turnSeen` from any socket of that member in this room cancels the timer and marks the member seen for the current generation, if it names the current mark and the member's `yours` is true. Any other `turnSeen`, naming an unknown, hidden or old row, is ignored with no answer and no close. Seen lasts for the generation, so a blackout toggled after the player looked sends nothing new, while Next then Previous makes a new generation and can alert again. A `turnSeen` names the mark, since a page knows no generation, and a late one from an earlier turn on the same row can only mute an alert to a member whose page was visible a moment before (D-261128-278). A page sends `turnSeen` each time its own turn notice fires while `document.visibilityState` is "visible", and when it becomes visible during that turn. It forgets what it sent whenever its mark changes, so Next, Next and Previous back to the player send it twice (D-261128-274). So any visible page of the member mutes every device of theirs.
5. **The send.** When the timer fires and the member's `yours` is still true and unseen, the watch calls `sink.turn(alert, still)` with the generation and a deadline 30 s ahead. `still()` answers true only while the actor is open, the generation is current, and the member's `yours` holds unseen.

A Next and then a Previous within 5 s sends nothing for the creature passed over, and an alert still queued for A when the turn goes A, B, A finds its generation gone. An undone Next that lands back on a player's creature alerts them, as their own page would. Closing the actor clears its timers, and every `still()` it handed out answers false from then on.

### 4.6 The sender (D-261128-234, 260, 271 to 273)

- A queue of 200 alerts, 4 sent at once, the oldest dropped past 200.
- **Right before each dispatch, and again before its retry,** the sender drops the alert when the deadline has passed or `still()` is false, then reads the member's live rows, joined with a current player grant as section 4.2 says. So a Next, a `turnSeen`, an unload or a kick while the alert waits stops it. The rate limits, the row's `vapid_key` and its own back-off are checked at the same moment, and a row they rule out is skipped without a request.
- One retry after 5 s on a 5xx or a timeout. A 429 skips that push host until its `Retry-After`.
- 201 or 202 records `ok_at` and clears `failures` and `denials`. 404 or 410 deletes the row. Each writes only the revision it sent to (section 4.2).
- **401 or 403 backs off that row only** (D-261128-271): 15 minutes, doubling with each denial up to a day, never deleting it, with a warning once per host per hour. A subscription made under another VAPID key answers so, and anyone who can join a room can PUT one, so one row's refusal never slows another's. A key change is mended by each page's renewal PUT.
- **The key fingerprint** (D-261128-272). Each row keeps `vapid_key`, the key the server offered at its PUT. After a key change, rows under the old key are skipped without a request, so a rotation sends no wave of 403s. They are kept, so each device's renewal PUT can rewrite every room it enrolled, and they go only with the grant's cascade, a device's DELETE or the session's expiry (D-261128-280). The fingerprint records only what the server offered. It proves nothing about the key the endpoint is bound to, so it is no defense against a hostile subscription by itself: the row's own back-off is.
- **A host-wide back-off** (D-261128-273), for the server's own token bug, counts only a 401 or 403 from a row that already succeeded under the current key (`ok_at` set, with the current `vapid_key`), judged on the revision read at dispatch, so a proven row whose endpoint a PUT replaced never counts (D-261128-282). One such answer backs off that push host for 15 minutes, doubling to an hour while it repeats. Nobody else can make such a row answer 401 or 403: a subscription's key never changes, and an unsubscribed one answers 404 or 410.
- 400 and 413 are a row's own problem (its keys, its size): each counts a row failure, and 5 in a row delete the row.
- `close()` aborts what is in flight, so a server stop never waits on a push service (design 15.4).

### 4.7 The contract between the server lanes

```ts
// server/push/types.ts
/** `turn` is the watch's turn generation (section 4.5), `deadline` epoch milliseconds. */
export type TurnAlert = { roomId: string; memberId: string; roomName: string; turn: number; deadline: number };
/** True while the room still wants the alert: its actor open, its generation current, the member's row theirs and unseen. */
export type StillWanted = () => boolean;
export type TurnAlertSink = { turn(alert: TurnAlert, still: StillWanted): void };
export const NO_TURN_ALERTS: TurnAlertSink = { turn() {} };
// ActorOptions gains: turnAlerts?: TurnAlertSink (default NO_TURN_ALERTS)
```

### 4.8 The service worker (public/sw.js, D-261128-228, 262, 264)

A plain script, copied as is by Vite, so it never has a hashed name and imports nothing a deploy could delete. It stays small, client/sw.test.ts runs it, and it has exactly four listeners. Each wraps all its work, posts included, in `event.waitUntil`.

- `install`: `self.skipWaiting()`, so a new copy takes over at once. Nothing else waits on it.
- `push`: parses the payload, checks `room` against the room id pattern and cuts `name` to 80 characters, then always shows a notification: "Your turn" with the room's name, tag `turn:<room>`, `renotify: true`, the 192 px app icon, `vibrate: [120, 80, 120]` and `data.room`. A payload it cannot read shows "RaccoonVTT" and "Open the app." It never stays silent, because Safari ends a subscription that receives pushes without a notification. It then posts `{ t: "turnAlertShown", room }` to that room's windows, found as the click finds them.
- `notificationclick`: closes the notification, then `clients.matchAll({ type: "window", includeUncontrolled: true })`, since a page that registered the worker is not controlled by it. It focuses the first window on that room's `/r/` path, never a `/display/` window. The match follows client/lib/router.ts: `/r/<segment>` with an optional trailing slash, the segment URI-decoded and read as `parseRoomId` reads it (trimmed, any case, spaces and hyphens dropped, I and L as 1, O as 0), and sw.test checks it against `parseRoute` over one table of paths (D-261128-276). Such a window holds this browser's one session in that room. Its grant can change role in place after the send (server/auth/grants.ts `putGrant`), so a late tap can focus that room's DM page. Focusing navigates nothing, so no role check is made (D-261128-277). With no such window it calls `clients.openWindow("/r/XXXX-XXXX")`. It never navigates a window, so no other room's unsent edits, which live only in page memory (client/lib/chunkLoad.ts), are thrown away.
- `pushsubscriptionchange`: reads `/api/config`, subscribes again under its key, and sends the new subscription to `PUT /api/turn-alerts` with `replaces` the old subscription's endpoint. When the event names none, or the request fails, the page's next room open mends it with its stored endpoint.

There is no `fetch` listener, so no request ever passes through the worker, and no `caches` use, `clients.claim()` or `controllerchange` handler. The page's reload rules (client/lib/buildReload.ts) and chunk-load handling see the network as today. A guard test fails if sw.js gains a fetch listener, `onfetch`, `caches`, `clients.claim`, `controllerchange` or a navigate call. The scope is `/`: with no fetch handler a scope controls nothing, and the plain root scope is the safest bet for iOS's tie between a Home Screen app and its worker.

**Updates.** Each room open with alerts on calls `registration.update()`, registered with `updateViaCache: "none"`, and the server sends `no-cache`. A changed sw.js installs and takes over at once. The payload's `v: 1` stays readable by every later worker.

**Off switch.** Only a `/api/config` answer of `turnAlerts: null` counts as off. Then a page that finds a registration unsubscribes and unregisters it, so a server owner who turns the switch off removes the worker from each device at its next visit.

### 4.9 Client by file

- **client/features/turnAlerts/support.ts** (new): `ready`, `homeScreen` (an iPhone or iPad without `PushManager`, not standalone), `none` (no secure context, no `serviceWorker` or `PushManager`) and `blocked` (`Notification.permission` is "denied").
- **client/features/turnAlerts/subscription.ts** (new), each call one at a time with the newest winning (D-261128-268):
  - `turnOn()`, from the switch's tap: permission, register, `pushManager.subscribe({ userVisibleOnly: true, applicationServerKey })`, PUT.
  - `turnOff()`: unsubscribe, DELETE.
  - `sync(roomId)` at room open. With the switch's newest tap on and permission granted, it renews a missing subscription, or one under another key by unsubscribing first, since Chrome refuses a new key over a live subscription. Then it PUTs, with `replaces` the stored endpoint when the endpoint changed. With the newest tap off, it unsubscribes any subscription it finds and DELETEs. A room whose DELETE failed keeps its row unknown, so the next open tries it again. Each room PUT carries the `order` and `gen` and each DELETE the `order` of section 4.2 (review round 7).
  - Since review round 8 it takes a tap only while the store is open, writes a room open's Open that waited for the store only while that page still shows the room and is visible, and journals a Leave or Off the store cannot take. Every call runs, under the lock, a fresh store's revoke of an unknown subscription and the journal's commit before its own work.
- **client/features/turnAlerts/store.ts** (new, review round 7): the IndexedDB store every tab shares, holding the switch's newest tap, each room's newest Open or Leave with its row, the endpoint record and the dropped endpoints. Each of the person's actions is one transaction begun in its handler, taking the next seq from the store's counter, and the store's epoch is its creation time then random characters. Since review round 8 the store is `loading`, `ready`, `failed` or `blocked`, a transaction begins only on an open connection, a failed write is never tried again on its own, and a page without the store keeps no second one in its memory. Its journal of Leaves and Offs lives in localStorage, one key per entry, `raccoon.turnAlerts.journal.<id>` (browser.ts, review round 9).
- **client/features/turnAlerts/useTurnAlerts.ts** (new): mounted in client/pages/Room.tsx for a player's own room only, never in DisplayRoom or a DM's View as a player. It runs `sync`, reads `/api/config` again on each socket open for the `turnSeen` rule (section 4.1), sends `turnSeen` (section 4.5, step 4) through a new `sendTurnSeen` in client/state/socket.ts, and closes this room's notifications (`getNotifications({ tag })`) when the page becomes visible, when the turn leaves the player, and on the worker's `turnAlertShown` while visible, heard through `navigator.serviceWorker.onmessage`.
- **client/features/turnAlerts/TurnAlertsGroup.tsx** (new), **client/features/device/ThisDevice.tsx**, **summaries.ts** and **search.ts**: the group, its folded line, and search names ("turn alerts", "notifications", "push", "lock screen", "buzz").
- **client/features/device/settings.ts**: `raccoon.turnAlerts`, "on" or "off", via `setting()`, which since review round 7 only mirrors what the store says for the display.
- **client/lib/api.ts**: `ServerConfig.turnAlerts` and the three routes.
- **client/panels/MenuPanel.tsx** (Leave room) and **client/pages/Home.tsx** (Forget): DELETE for that room, so a player who left the table is not buzzed. Opening the room again adds it back, whatever the switch says, and with the switch on stores its row (review round 6). Home shows the notice of section 1 for a Leave the browser could not save yet (review round 8).
- **client/lib/secureContext.test.ts**: the API scan adds `PushManager` and `Notification`, and the new users join `GUARDED`, each checking the API first.

## 5. Performance and caps

- A commit during a fight builds one player context per owner of the acting row, as seatView does for every player op. Outside a fight, or with a DM-run acting row, it costs one comparison.
- A send is one ECDH, three HKDF calls and one AES pass, well under a millisecond, and about 620 bytes on the wire.
- Rate limits (D-261128-234): a row gets at most one push every 15 s and 40 an hour, a room 300 an hour. A push over a limit or past its deadline is dropped, never held, since a late "Your turn" is worse than none.
- On the phone the worker sleeps until a push wakes it. Nothing runs during play but one `turnSeen` frame per own turn.

## 6. Keyboard, touch and accessibility

No new key or gesture, so the shortcut sheet does not change. The switch is the app's Switch, a 44 px row, named "Alert me on my turn" and described by its help and status lines. Its state changes are announced in the polite live region ("Turn alerts on.", "Turn alerts off.", or the refusal's words), and focus stays on the switch while it is busy and after. A switch the store cannot turn on reads as disabled through `aria-disabled` rather than the native attribute, so the Off that put it there keeps focus on it (D-261129-465). The status line keeps 4.5:1 contrast in both themes, and the warning line uses the warning color as other refusals do. Nothing moves, so reduced motion changes nothing. The notification follows the system's own accessibility.

## 7. Assets

None. The notification uses the existing `/icons/app-192.png`. No badge icon is drawn for it (D-261128-238).

## 8. UI checklist and cases

- Loading: "Turning on…" with the shared indicator past 200 ms, the switch busy and refusing a second tap. "Loading…" the same way while the store opens, with no tap taken. Every path ends on or off, or a line from section 1.
- Keys, focus, screen readers: section 6. Large sizes: the group's lines wrap at 320 px and 130%, with the switch in its row.
- Alignment: the group, folded and open, joins the sweep's roots in e2e/alignmentRoom.ts at 1440x900, 390x844 and 320x568, at 100% and 130%.
- Exact words: section 1.

| Case | Expected | Test |
| --- | --- | --- |
| Server switch off | Group hidden, routes 404, no worker registered | turnAlerts.itest, turnalerts.e2e |
| Tap the switch, permission granted, then denied | On with a row stored, then Blocked words | turnalerts.e2e |
| iPhone Safari, not installed | Home Screen words, switch disabled | support.test |
| DM grant PUTs | 403 not_a_player | turnAlerts.itest |
| Endpoint on an unlisted or private host, bad p256dh | 400 push_service_unknown, push_keys_bad, nothing stored | pushServices.test, turnAlerts.itest |
| Next to Bree, her phone locked | One push after 5 s, decrypting to the payload | turnWatch.itest, turnAlerts.itest |
| Next to Bree, her laptop page visible | No push to any of her devices | turnWatch.itest |
| Next to Cara, then Previous within 5 s | No push to Cara, Bree alerted again unless seen | turnWatch.random.test |
| Blackout lifted, or the party moved to the fight's scene, on Bree's turn | Push | turnWatch.test, turnAlert.transition.test |
| Blackout toggled after Bree's page sent turnSeen | No push | turnWatch.test |
| Bree's character, then her companion, act in a row | Two alerts from the watch, and the second is dropped by a device's 15 s gap when it comes within 15 s of the first, so it does not buzz again (D-261128-376) | turnWatch.test, turnAlert.transition.test, sender.test |
| The round wraps back to Bree | Alert | turnWatch.random.test |
| An alert queued for A, then the turn goes B and A again | The first A alert dropped | turnWatch.random.test, sender.test |
| Bree's page visible through Next, Next, Previous | turnSeen sent twice, no push | useTurnAlerts.test |
| turnSeen for an unknown, hidden or old row | Ignored, socket open, no answer | turnWatch.test, ws.itest |
| Next, turnSeen, unload or kick while the alert waits in the queue | Dropped before dispatch and before the retry | sender.test, turnAlerts.itest |
| Alert past its 30 s deadline | Dropped | sender.test |
| Hidden row, blackout, a row on a scene the party is not on | No push | turnAlert.test, turnAlert.transition.test, turnWatch.test |
| The member's own creature acting under fog | Push, as their strip shows it (D-261128-304) | turnAlert.test, turnAlert.transition.test |
| DM hands Bree the acting token | Push | turnWatch.test |
| Room loads with Bree acting | No push | turnWatch.itest |
| Password change, removal | No push, rows gone or skipped by epoch | turnAlerts.itest |
| 410 | Row deleted | sender.test |
| 401 or 403 on a row never proven | That row backed off and kept, one warning an hour, the host's other rows unaffected | sender.test |
| A hostile row and a stale-key row on FCM beside Bree's good row | Bree's push goes at once, the stale row gets no request | sender.test |
| 401 or 403 on a row proven under the current key | The host backed off | sender.test |
| Key changed, sweep run, then a renewal from only one of two enrolled rooms | Old-key rows skipped without a request and kept, then both rooms alert | sender.test, turnAlerts.itest |
| A 201 or a 410 that lands after a PUT replaced the endpoint | Nothing changes on the new row | sender.test, turnAlerts.itest |
| A proven row PUT with a new endpoint, which answers 403 | That row backed off, the host not | sender.test |
| 400 five times in a row | Row deleted | sender.test |
| 429 with Retry-After | That host skipped until then | sender.test |
| Next pressed 20 times in a minute | At most 4 pushes to a row | sender.test |
| Two rooms enrolled, the endpoint renews | Both rows rewritten by one PUT with `replaces`, or by the worker's PUT | turnAlerts.itest, subscription.test, sw.test |
| Server key changed | Old subscription unsubscribed, new one PUT with `replaces` | subscription.test |
| Setting off, unsubscribe or DELETE fails | Retried at the next room open | subscription.test |
| Topic | Same for one subscription, different across two in one room | webPush.test |
| Reconnect to a server whose config read is pending or failed | No turnSeen sent | useTurnAlerts.test |
| Leave room, Forget | Row deleted | turnalerts.e2e |
| Notification shown, page becomes visible | Notification closed | turnalerts.e2e |
| Tap with the room's page open but not controlled | That page focused | sw.test |
| Tap with only another room's page and a display open | New window opened, neither touched | sw.test |
| Tap after this session's grant became the DM's | That room's page focused, nothing navigated | sw.test |
| Room paths with a hyphen, lower case, look-alikes, percent-encoding, a trailing slash, and /display/ | A match exactly where parseRoute reads that room | sw.test |
| Unreadable payload | "RaccoonVTT", "Open the app." | sw.test |
| Missing chunk with the worker installed | The chunk-load error text and update path as before | turnalerts.e2e |
| A failing send | No endpoint or key in the log | sender.test |
| TURN_ALERTS=1 with the development key or an http or localhost origin | Boot refused, unless TURN_ALERTS_FAKE_PUSH outside production | config.test |
| Local mode with TURN_ALERTS=1 | Boot refused with its reason | config.test |

## 9. Tests by file

- **server/push/webPush.test.ts**: RFC 8291 Appendix A byte for byte through the internal function, two encryptions differing, a round trip at 512 bytes, the header layout, the headers, and the Topic's two properties.
- **server/push/vapid.test.ts**: the same key from the same secret and another from another, WebCrypto verification, 64-byte signatures, the exact header, `aud`, `exp`, and `k` equal to `/api/config`'s key.
- **shared/pushServices.test.ts**: each listed host, `evil.notify.windows.com.example.com`, userinfo, a port, `http:`, IP literals, a long URL, normalization.
- **server/push/sender.test.ts**: every status, outcome writes conditional on the revision, the row back-off, the fingerprint skip, the host back-off from proven rows only and its once-an-hour warning, a hostile and a stale row beside a good one on one host, retry, Retry-After, the queue's cap and drop order, the deadline, `still()` before dispatch and before the retry, the rate limits, close in flight, and the log scan.
- **shared/turnAlert.test.ts**, and **client/features/encounter/turnAlert.transition.test.ts** (fast-check): over generated sequences of rooms, for each member, the server's alert at a step fires exactly when the client's `turnAlert` over that member's projected sequence fires loud and the member has not sent `turnSeen` for that mark. The sequences hold Next, Previous, blackouts on and off, player scene changes, hidden rows, fog, ownership changes, lent monsters, and characters with several owners.
- **server/rooms/turnWatch.random.test.ts** (fast-check): random sequences of commits, consecutive rows of one owner, round wraps, `turnSeen` early, late and wrong, timers, kicks and closes. Invariants: at most one send per member and generation, none after a seen, none for a mark no longer current, none while not `yours`, none after close, and every handed-out `still()` false once its generation is gone, A, B, A included.
- **server/rooms/turnWatch.itest.ts**: a real actor with a recording sink, live DM and player sockets, replay at load sending nothing.
- **server/http/turnAlerts.itest.ts**: the routes, `replaces` as an endpoint across two rooms, a key change, a sweep and a renewal from one of two rooms with both then alerting, delayed outcomes after a replacement, after a key change a PUT repeating a proven row's same endpoint leaving it unproven so its 403 backs off only itself, the session route creating nothing, caps and cascades against Postgres, then the fake push service (an HTTP server on loopback, reached through `TURN_ALERTS_FAKE_PUSH`) that checks the VAPID token, decrypts with the test's own code, and answers 201, 401, 410, 429 or 500 as scripted, with a kick and an unload while an alert waits.
- **client/sw.test.ts**: runs public/sw.js in a `node:vm` context with fake `self`, `registration` and `clients`, whose `matchAll` returns uncontrolled windows only with `includeUncontrolled`: the words, tag and data, the unreadable payload, the click paths (uncontrolled match, other rooms and displays untouched, no navigate), waitUntil around every promise, `pushsubscriptionchange` with and without an old subscription, the room match against `parseRoute`, and the guard.
- **client/features/turnAlerts/support.test.ts**, **subscription.test.ts**, **useTurnAlerts.test.ts**: each support state, the newest call winning, renewal on a key change after an unsubscribe, `replaces`, the off cleanup and its retry, the per-socket config rule for `turnSeen`, and Next, Next, Previous sending it twice.
- **e2e/turnalerts.e2e.ts** (Chrome, the server with `TURN_ALERTS=1` and the fake push service): the switch with permission granted and denied through Playwright's permissions, `pushManager.subscribe` stubbed to a listed host with real keys made in the page, the row stored, a DM's Next with the player's page visible (no push) and frozen through CDP `Page.setWebLifecycleState` (one push), a push dispatched in the worker shown and closed when the page shows, Leave room, and the missing chunk. Plus `reach`, and alignment-settings for the new root.
- **server/config.test.ts**: the switch, the key and origin refusals, the fake origin refused in production, local mode's refusal.

Each new test must fail with its fix removed, per the common rules.

## 10. Lanes

A, B and C start at once on the contract in section 4.7. A's first commit is server/push/types.ts with the `turnSeen` line in shared/protocol.ts, and B and C stack on it. D runs any time. The stack lands A, B, C, D.

- **A, push on the server (M)**: server/push/types.ts and shared/protocol.ts (the contract commit), vapid.ts, webPush.ts, sender.ts, store.ts and their tests, shared/pushServices.ts and test, shared/apiErrors.ts, server/http/turnAlerts.ts and its itest, server/http/rooms.ts, server/http/static.ts, server/config.ts and test, server/app.ts, db/schema.sql, and the comments in server/auth/playerSecret.ts and server/rooms/idKeys.ts.
- **B, the trigger (M)**: shared/turnAlert.ts and test, shared/project.ts (`ownsEntry`), shared/permissions.ts (its method calling it), client/features/encounter/turnAlert.transition.test.ts, server/rooms/ws.ts, server/rooms/actor.ts, server/rooms/turnWatch.ts and its three tests.
- **C, the client (M)**: public/sw.js, client/sw.test.ts, client/features/turnAlerts/, client/features/device/ThisDevice.tsx, summaries.ts, search.ts, settings.ts and their tests, client/lib/api.ts, client/state/socket.ts, client/pages/Room.tsx, client/panels/MenuPanel.tsx, client/pages/Home.tsx, client/lib/secureContext.test.ts, e2e/turnalerts.e2e.ts, e2e/harness.ts (the switch and the fake push service), e2e/alignmentRoom.ts, and FEATURES.md in its last commit (This device, Search, Running the server, and what the push services learn).
- **D, operations and docs (S)**: docker/squid.conf (a `push_hosts` ACL on the strict port, its comment saying why `.notify.windows.com` alone takes a leading dot), server/assets/egress.ts (its comment naming the push hosts on the strict port), selfhost/compose.yml regenerated by `pnpm selfhost`, docker-compose.server.yml and selfhost/compose.yml passing `TURN_ALERTS`, docker/server.env.example and selfhost/env.example, docs/self-hosting.md (the switch, the hosts an egress proxy must allow on 443, the key rules, what a changed or leaked key means, `restart egress` after the update, the rollback leaving a harmless worker, the desktop app having none), docs/operations.md (the log lines, the old worker after a rollback), docs/assurance-case.md (the push services as an actor, the new boundary row, the key leak), docs/design/design.md (10.6, 14.5, 15.3, 15.5, 16.1), and this note as docs/design/design-v1-turn-alerts.md with its README entry.

The DM guide's line for players waits for the one guide pass after the feature run, as the guide-pass rule says.

## 11. Decisions

Each decision in short:

- **D-261128-220**: Web Push behind `TURN_ALERTS=1`, off by default.
- **D-261128-221**: the payload holds the room id and name only, padded to 512 bytes.
- **D-261128-222** (revised r2): the server alerts after a 5 s grace, unless a page of the member sent `turnSeen`, rechecked by generation at fire and at send.
- **D-261128-223**: any visible page of the member mutes all their devices.
- **D-261128-224** (revised r2): one row per session and room, cascading from the grant, renewed across rooms by `replaces`, the old endpoint.
- **D-261128-225** (revised): the VAPID and Topic keys derive from `ROOM_SECRET_KEY`, and the docs say what a changed or leaked key does.
- **D-261128-226** (revised): Web Push in node:crypto under the rules in section 4.4, to add no dependency.
- **D-261128-227**: the push hosts on squid's strict port as their own ACL, checked by the server at subscribe and at send.
- **D-261128-228** (revised): public/sw.js, plain, root scope, no fetch handler, four listeners.
- **D-261128-229**: one device-wide switch in This device, after Sounds.
- **D-261128-230**: no prompt during play.
- **D-261128-231**: iPhone and iPad Safari show the Home Screen steps.
- **D-261128-232**: the group shows only while the server offers alerts, and local mode refuses them.
- **D-261128-233**: DMs get no alerts.
- **D-261128-234** (revised r2): the rate limits and the queue, late alerts dropped, back-offs per row and per host as 271 to 273 say.
- **D-261128-235** (revised r3): how a row dies: the grant's cascade, DELETE, 404 or 410, five 400 or 413 in a row, and the sweep of rows without a current player grant. Old-key rows and age are no reason.
- **D-261128-236**: `turnSeen` is a socket message, not an op.
- **D-261128-237** (revised): TTL 600 s, Urgency high, a Topic per subscription, a tag per room.
- **D-261128-238**: no badge icon.
- **D-261128-239**: the docs say what the push services learn.
- **D-261128-260** (revised r2): alerts carry their turn generation, a 30 s deadline and `still()` through the queue.
- **D-261128-261** (revised r2): each owner's `yours` recomputed on every commit, alerting on false to true, seen scoped to the generation.
- **D-261128-262** (revised r2): a tap focuses only this room's own window, which a late tap may find a DM page, else opens one, never navigates.
- **D-261128-263**: the Topic is keyed by room and subscription.
- **D-261128-264** (revised r2): renewal rewrites every row holding the old endpoint, sent as itself, and the worker handles `pushsubscriptionchange`.
- **D-261128-265**: `turnSeen` waits for a config read begun after its socket opened.
- **D-261128-266** (superseded by 271 to 273): 401 and 403 never delete a row.
- **D-261128-267**: real pushes need a real key and an https origin off localhost, tests excepted.
- **D-261128-268**: the off state cleans up any subscription it finds and retries, and a new key unsubscribes first.
- **D-261128-269**: one token-first ownership helper, the reducer's own rule left alone.
- **D-261128-270**: a turn generation scopes timers, seen state and `still()`. **278**: `turnSeen` names the mark, not the generation.
- **D-261128-271**: a 401 or 403 backs off that row alone, up to a day. **272** (revised r3): each row keeps the key fingerprint offered at its PUT, and rows under another key get no request but stay. **273**: a host-wide back-off only from rows proven under the current key. **279** (revised r3): every endpoint change, a plain PUT included, clears all outcome fields.
- **D-261128-274**: a page sends `turnSeen` each time its turn notice fires while visible. **275**: `replaces` carries the old endpoint, normalized and hashed by the server.
- **D-261128-276**: the worker's room match is tested against the router. **277**: no role check before a tap's focus. **280**: old-key rows kept while their grant lives. **281**: every outcome write and delete names the row's revision. **282**: the host rule judges the revision read at dispatch.

## 12. Look hardest at

1. D-261128-261 and 222: recomputing each owner's answer on every commit, against the client's `turnAlert` in the transition test, and the seen rule.
2. D-261128-226: hand-written RFC 8291 and VAPID against the real push services, which only a live server can prove. A real-device check on an iPhone Home Screen app, Android Chrome and one desktop browser belongs in the deploy's live play.
3. D-261128-260 and 270: `still()`, the generation and the deadline around every dispatch and retry.
4. D-261128-271 to 273: the back-off split between a row and its host, and the fingerprint's limits.
5. D-261128-262: the click's match, since a DM page or another room's page must never be taken over.
6. D-261128-225: tying the VAPID key to `ROOM_SECRET_KEY`, now with the leak's limits written down.

## As built

Where the build went its own way, by lane, with the decision that settled each, then the fixes of the build review's first round.

**Lane A, the routes and the sender.**

- **Any 2xx proves a row** (D-261128-290), as 201 and 202 do in section 4.6. A 3xx, or a 4xx section 4.6 does not name (405, 406, 409), changes nothing on the row and is not retried.
- **A content type** (D-261128-291). Each request also carries `Content-Type: application/octet-stream`, as RFC 8030 shows, beside the headers section 4.3 lists for webPush.ts.
- **Every loopback origin is refused** (D-261128-292). `TURN_ALERTS=1` refuses any `*.localhost` host, any 127.0.0.0/8 address and a trailing dot, not only the three names in section 4.3.
- **A 429 without a readable `Retry-After`** skips its host for 60 s, and a `Retry-After` is held to 24 hours (D-261128-293).
- **DELETE without a room session** answers 204 and charges no bucket, since such a device holds no row, so the off state's cleanup never retries it at every open (D-261128-294).
- **The rate limits live in the sender's memory** (D-261128-295). The 15 s gap and 40 an hour per row, and 300 an hour per room, are charged at a first dispatch and not by its retry, and a restart forgets them.
- **"4 sent at once"** is 4 alerts at once, each sending to its member's rows together, and each row's retry waits from its own answer (D-261128-296).
- **A cap refusal rolls back the whole PUT** (D-261128-298), its `replaces` rewrite of other rooms included. A `replaces` that is no URL is `400 push_endpoint_bad`, and one on a host the list has since dropped is still matched.
- **The routes' bucket** of 30 an hour per session counts every call, a refused one included (D-261128-299).
- **`turn alert dropped`** (D-261128-348). The sender logs each alert it drops, with the room, a `reason` of `late`, `queue full` or `rate limit`, and the host for a rate limit, beside the `turn alert sent` line section 3 describes. docs/operations.md names both lines.

**Lane B, the trigger.**

- **One alert per rise** (D-261128-300). A member is alerted at each rise of their `yours` within a turn generation, and a fall drops the pending timer, so a blackout set and lifted after an unseen alert alerts again, as the page's own "Your turn" does. Section 9's random invariant reads "at most one send per member and rise". `still()` holds that rise (D-261128-301).
- **Fog never stops an owner's alert** (D-261128-304). A member's own creature stands above the fog (shared/project.ts `isAboveFog`), so their strip shows their turn, and the alert follows `activeRowShownTo`. Sections 3 and 8 say so now.
- **The watch starts at the end of the load,** after `reconcileKinds`, so a kind the load corrects never alerts (D-261128-302). The actor ignores a display's or a preview's `turnSeen` itself, beside ws.ts closing that socket (D-261128-303).
- **server/rooms/turnWatchTesting.ts** (D-261128-344) is a test kit section 9 does not name: `FakeTimers`, `recordingSink` and `T0`, shared by turnWatch.test, turnWatch.random.test, turnWatch.itest and the client's transition test. Nothing in it runs in the app.
- **The case table's ws.itest case lives in server/rooms/turnWatch.itest.ts** (D-261128-345). A `turnSeen` for an unknown, hidden or old row runs there over the real socket: no frame in reply, `ping` still answered, the alert still sent.

**Lane C, the client, the worker and the e2e.**

- **More client files** (D-261128-346). Beside section 4.9's files, client/features/turnAlerts/ holds browser.ts (the real browser and server the controller is handed), server.ts (the config read as on, off or unknown), status.ts (busy, the refusal line and the live region), words.ts and TurnAlertsGroup.test.ts. client/lib/folds.ts adds the group to This device's sections, and client/features/modules/surfaces.ts and ownership.golden.json place its controls and search ids. `turnSeen` reaches the socket through `turnSeenLink(store)`, as the sound engine's time link does, not a `sendTurnSeen`, and it also waits for that socket's snapshot.
- **Later pages are controlled** (D-261128-347). Section 4.8 says a page is not controlled by the worker. That holds only for the page that registered it: every page loaded later under `/` has the worker as its controller, fetch listener or not, as e2e ta-9 sees. Nothing else changes. With no fetch listener every request still reaches the network, which ta-9 proves with a missing chunk, and the click still searches with `includeUncontrolled`.
- **The worker's posts** are heard through `addEventListener("message")` and `startMessages()`, the same queue as the `onmessage` section 4.9 names, which stays untouched (D-261128-349).
- **e2e ta-6 hides the page** through the visibility the page reads, as a locked phone does, rather than freezing it through CDP `Page.setWebLifecycleState` as section 9 says. A headless page always shows, and under the freeze it went on sending `turnSeen` (D-261128-318).
- **The guesses.** The blocked words also show for a site already blocked and for a dismissed prompt (D-261128-311). Leave room and Forget send DELETE only for a player's room (D-261128-312), whatever the switch says since review round 2 (D-261128-370), and only from a device that may hold a row (D-261128-372). A room open that cannot renew without a tap turns the switch off with a line saying why (D-261128-314). A tap on the unreadable payload's notification opens Home (D-261128-315). A browser that does not say which key a subscription was made under keeps it at each room open (D-261128-316). The group is also hidden in a DM's view as a player.

**Review round 1.**

- **Two tabs share the switch** (D-261128-340, TURNALERTB-SOL-01). A storage listener takes another tab's `raccoon.turnAlerts`, and a room open and a turn-off read the stored choice fresh before touching the browser's one subscription. A turn-off yields to another tab's later turn-on. Since review round 2 each call of the controller runs under the browser's Web Lock `raccoon.turnAlerts` and reads the switch inside it, so no tab changes the subscription while another is between its read and its PUT. A browser without Web Locks keeps each page's own queue (D-261128-371).
- **Leave room and Forget wait their turn** (D-261128-341, TURNALERTB-SOL-02). Their DELETE runs in the controller's queue after a room open under way. A room open or a turning on begun before them that has not sent its PUT yet skips it, and one whose PUT is out lands before the DELETE, so no row comes back. The DELETE goes even while the switch reads off, since a first turning on reads off until its PUT lands (D-261128-370). A device with no endpoint stored, no subscription and no PUT sent for the room never enrolled and sends none, so a server without turn alerts sees no DELETE (D-261128-372).
- **Renewal names both old endpoints** (D-261128-342, TURNALERTB-SOL-03). After the worker's renewal and then a key change, the rows can hold the endpoint just dropped and the one this page stored. The room's PUT names the dropped one as `replaces`, kept in `raccoon.turnAlerts.dropped` until a PUT lands, and a `PUT /api/turn-alerts` then names the stored one. The server is unchanged.
- **A dropped `turnSeen` is sent again** (D-261128-343, TA-B-OPUS-05). When a socket's config read has said on and its snapshot has come, the page sends `turnSeen` for its own current turn if it is visible and has not sent one for that turn. Nothing is queued (D-261128-265).
- **Docs** (TA-B-OPUS-01 to 04). This section, the fog claim dropped from sections 3 and 8, FEATURES.md and docs/assurance-case.md, docs/operations.md naming `turn alert dropped` and its timing, and server/assets/egress.ts naming the strict port's lists by role.

**Live play LP65.**

- **The worker asks each window which path it shows** (D-261128-373, LP65-CLICK-1). Chrome's `client.url` keeps the URL a page loaded at, and the app enters a room from Home with `history.pushState`, so a room page reached from Home was missed and a tap opened a second window. Before a tap's focus and a push's `turnAlertShown`, the worker posts `{t:"whichPath"}` to each window with a MessageChannel port, and every page answers its `location.pathname` from a listener client/main.tsx starts (client/features/turnAlerts/pathAnswer.ts). A window that does not answer within 250 ms, or answers something else, is no match, so the tap opens a window of the room rather than focus one that may show another (D-261128-394, TURNALERTB-SOL-05). Nothing is navigated.
- **Every room enrolled before alerts again after off and on** (D-261128-374, LP65-ROWS-2). A key per room, `raccoon.turnAlerts.room.<id>`, lists the rooms this device wants alerts in, as review rounds 3 to 5 have it below. A PUT whose subscription no old endpoint leads to, as after the switch or the server went off and on, also stores it in each listed room. A room that answers `no_session`, `no_access` or `not_a_player` leaves the list, and Leave room and Forget take theirs off it.
- **Every page drops the worker once the server stops** (D-261128-375, LP65-OFF-3). Only a player's room open runs the sync, so a device whose pages are a DM's, or Home, kept its worker and subscription after `TURN_ALERTS` went off. Each page load, whatever the page, now asks the controller to drop both while the config read says off. A browser without the worker reads no config for it.
- **A second alert within 15 s does not buzz again** (D-261128-376, LP65-DOCS-4). The watch makes two alerts for a character and the companion acting right after it, but the sender's gap of 15 s per device and room drops the second when it comes sooner, with `turn alert dropped` and reason `rate limit`. The rate limit stays, and the first alert still stands. Section 1's "buzzes again" holds only past the gap.

**Review round 3.** These replace the newest-wins rule of D-261128-268 and the round 1 and 2 fixes' bookkeeping with two shared facts in storage, so the end follows the order the person acted in, whatever order the work finishes in.

- **The newest tap decides** (D-261128-390, TURNALERTB-SOL-01). Each tap writes `raccoon.turnAlerts.tap`, `{"seq":7,"on":true}`, numbered after every tap of every tab before it. A turning on yields when a newer tap exists as its turn comes and again just before it sets the switch, and a turning off yields at its start, so an older turning on that ends late never outlasts a newer turning off. A turning on that is refused leaves the newest tap off. A device that turned alerts on before taps were numbered reads its stored switch.
- **Rooms are listed as the person acts** (D-261128-391, TURNALERTB-SOL-04). A tap on as a player lists its room, and a room open lists its room while the newest tap is on, both at the call. Leave room and Forget take it off at the call. Every call then runs in turn under the lock, none skipped by a newer one, and a PUT goes only for a room still listed when its turn comes, so a late answer never brings a room back. Forget's DELETE skips a room opened again since, and goes only from a device that may hold a row (D-261128-372).
- **A DM's page turns alerts on for the rooms this device plays in** (D-261128-392, TURNALERTB-SOL-06). From a DM's page the turning on stores no row for the DM's own room, but a new subscription that no old endpoint leads to is stored in every listed room, and the old endpoints are renewed through `PUT /api/turn-alerts`.
- **The permission prompt comes before the lock** (D-261128-393, TA-B-OPUS-07). A prompt left open in one tab holds no other tab's room open, Leave or Forget.
- **A model test of the controller** (D-261128-395). client/features/turnAlerts/subscription.model.test.ts runs two or three tabs over one storage, lock, subscription and server, through random taps, room opens as a player and as the DM, Leave room, Forget, the worker's renewal and key changes, with every await the fakes answer paused and resumed in any order. Once all has settled, the subscription and stored switch follow the newest tap, the saved list is the rooms enrolled and not left since, the rows under the live subscription are that list while on, no DM's room has a row, and a device that never turned alerts on sent no request. On the controller before this round it failed all but the DM rule.

**Review round 4.** Web Storage locks nothing across tabs, and a write can fail in a private mode or on a full disk, so the controller no longer takes a read then a write as one step, or a write as landed. Review round 5 below replaces this round's single values for the tap, each room and each row with records.

- **Storage says whether a write landed** (D-261128-400). `Keep.set` returns false where the browser refused, and the controller keeps this page's own value in memory for that key, so its choices stand on a device whose storage refuses writes. The device switch's store already gives the page's own value where storage did not keep its write.
- **A tap has its own identity** (D-261128-401, TURNALERTB-SOL-07, SOL-01). The tap is `{"seq":7,"at":1764360000000,"id":"k3x9q2","on":true}`, compared by its id and ordered by when it was made, then by its number, since a tab that read storage before another tab's tap numbers its own too low. This page's newest tap is kept in memory and stands unless a newer tap is seen in storage, so a turning off whose write failed still unsubscribes, and of two taps made at the same moment and numbered alike the one storage kept decides.
- **One key per room, and one for its row** (D-261128-401, TURNALERTB-SEC-01, SOL-08). A room's wanting alerts is `raccoon.turnAlerts.room.<id>`, written by the person's actions alone, so adding one room and dropping another are separate single writes. The endpoint its row was stored under is `raccoon.turnAlerts.row.<id>`, written by the work once the server has it. A turning on and every room open store each listed room whose row is not under the current subscription, which replaces the round's "no old endpoint leads there" test.
- **A tap holds its own Web Lock until its turning on ends** (D-261128-401, TA-B-OPUS-09). A room open that finds the newest tap on with the switch off asks for that tap's lock with `ifAvailable`. Granted, the tapping tab has closed, so the tap is ended and the switch followed. A tab still at its permission prompt holds the lock. Without Web Locks the next tap ends it.
- **What the strengthened model found next** (D-261128-402, TA-B-OPUS-08). A turning on refused while an older one's subscription stands drops that subscription. A room open that is not listed still moves the listed rooms' rows when it renews the subscription. A subscription the worker renews while a PUT is out is stored once the PUT lands. Unsubscribing looks again, since the worker can renew while the page drops the old one, and a key change drops a subscription the worker renewed under the old key before it subscribes under the new one. A page holding several endpoints the rows may be under renews from the oldest and sends the room's PUT, which names the newest, last, so a move the worker lands between two of its requests still meets a later one.

**Review round 5.** Web Storage can give another tab a write after a newer one, so a single value ends as whichever write landed last, whatever order the person acted in. Every fact the person's actions or the server's answers write is now a set of records, which a late write only adds to, and every tab that holds the same records reads the same answer from them.

- **Records, and how every tab reads them** (D-261128-410, TURNALERTB-SOL-01, SEC-01, TA-B-OPUS-12). Each tap is `raccoon.turnAlerts.tap.<id>`, `{"seq":7,"at":1764360000000,"on":true}`. Each Open and Leave of a room is `raccoon.turnAlerts.room.<room>.<id>` with `"open"`. Each answer the server gave for a room's row is `raccoon.turnAlerts.row.<room>.<id>` with `"endpoint"`: null once its DELETE landed, and "" where a request failed and a row may be there or not. The endpoint stored is `raccoon.turnAlerts.endpoint.<id>` the same way, null once unsubscribed. Each endpoint a key change dropped is `raccoon.turnAlerts.dropped.<id>`, until a renewal names it. A record's `seq` is one above every record its maker saw, and its `at` is the device's clock, but never below one above any record its maker saw. A record dominates another when both are greater, so a record made after its maker saw another dominates it, a clock stepped back included. The switch is wanted on exactly when one tap on dominates every tap off, and a room is listed exactly when one Open dominates every Leave. Where neither of two records dominates, as for taps made in two tabs that had not seen each other, or at one moment, the tap off or the Leave wins, and one more tap or room open decides. Row and endpoint records are not ordered by their stamps (D-261128-415): the tab that writes an answer drops every record of the same thing it had seen, since its answer came after them whatever the clock says. A record it had not seen, from another tab, stays beside it, and the row or endpoint is known only where all its records agree. Unknown, a listed room is PUT, a room left is deleted, and an endpoint is named in no `replaces`.
- **Pruning** (D-261128-410). A tap on or an Open that any record dominates goes, and a tap off or a Leave that another of its own kind dominates. One dominated only by a tap on or an Open stays, since were that one ended it would decide again. Each piece of work prunes before it reads and after it ends, so a tab that follows a change finds nothing left to prune. Past 100 rooms left with no row, the rooms left longest ago are forgotten.
- **A renewal moves no row record** (D-261128-414). The server moves the rows a `replaces` names, but which rows those were is not taken from it: the worker may have moved them to an endpoint no page stored, and a tab whose records lag another's may name an endpoint already dropped. A room's row record changes only with that room's own answer, so after the endpoint changes each listed room is PUT once, which replaces round 2's single PUT for every room (TURNALERTB-SOL-03).
- **The person's Open is always written** (D-261128-410). As a Leave is, an Open is written whatever this page reads, since a Leave in another tab that this page has not yet seen may be older, and the Open must then outrank it where it can.
- **Cleanup comes from the records** (D-261128-410). `raccoon.turnAlerts.cleanup` is gone. A room open DELETEs each room whose row record says a row may be there while the room is not listed, or while the switch is wanted off. A DELETE that fails leaves its record, and a PUT that fails marks the row unknown, so each is tried again.
- **A tap's work goes on while no other tap dominates it** (D-261128-411). A turning on goes on, at its turn and again before it sets the switch, only while no other tap dominates its own and the taps say on. A turning off goes on only while no other tap dominates its own. A refused turning on rewrites its own tap as off, keeping its stamp, so a newer tap still outranks it, and puts the switch off where the taps now say off.
- **Each tab follows another's change** (D-261128-412). browser.ts hears another tab's tap, Open, Leave, stored endpoint or switch as a `storage` event and runs the room open's work with no room of its own, under the lock, so a record that lands after a tab's work ran is followed there. The stored endpoint changes as a tab subscribes or unsubscribes, which a tab whose records lag may do against the taps. A record that goes changes nothing to follow, so its event is not followed. The event never fires in the writing tab, which follows its own change in its own work, records kept only in memory included. Following a change that leaves nothing to do writes nothing, so a round of events ends.
- **A tap on holds its lock until its page's next tap** (D-261128-412). The lock lasts past a turning on that ended on, until the page's next tap, the tap's ending, or the page's closing. A room open in another tab that reads the switch off, as when an older write of it landed last, then leaves a tap whose page is open be, and that page puts the switch back. A device's own stop, a renewal the browser refuses without a tap, writes a tap off of its own, so no tab waits on the tap on.
- **What the model runs** (D-261128-413, TA-B-OPUS-10, OPUS-11). Each kind of run is its own property with its own count, 300 by default, and the suite takes about half a minute. A run that does not settle in 20 s fails with its seed. Refusal runs answer from a fixed number of dice, then answer well, since tabs that each hear a server whose config flaps follow it, and one another, for as long as it flaps. Late runs hold each write until a landing of its own, each tab's in order and the tabs' in any order, with a storage event to each other tab it changes. Half of them keep the clock moving on, so the person's order can be asked for there. In the rest the clock stands still for a few actions, as a privacy mode's coarse clock does, or steps back, and two tabs can tap at one moment. A tab can close, which lets its locks go and drops its pending answers. After a close that left work under way, or a tap on with the switch off, the person opens a room in another tab. No tab may end the newest tap of a page still open. The suite fails unless the runs land a write after a newer one, tie the clock, step it back, make two records neither of which dominates, and end a closed tab's tap.

**Review round 6.** Round 5's records hold. This round closes what a request still on the wire and a burst of writes inside one millisecond could still undo, and bounds what rooms left long ago keep.

- **A record's time rises by a thousandth of a millisecond** (D-261128-420, TURNALERTB-SOL-01, SEC-01). A record's `at` is the device's clock, but never below a thousandth of a millisecond above any record its maker saw, where round 5 used a whole millisecond. A burst of writes in one millisecond then runs ahead of the clock by well under a millisecond, so with a clock that never steps back and moves on at least a millisecond between two of the person's actions, a later tap off or Leave decides even from a tab that has not yet received the earlier records: no earlier tap on or Open has the later time. A later tap on or Open from such a tab can lose to an earlier tap off or Leave, which ends with the switch off, and one more tap turns it on. With the clock standing still or stepping back, two actions neither tab saw the other make still order by their stamps alone, and every tab agrees on the result. An action made after its tab received every earlier record decides whatever the clock does.
- **Rooms left long ago** (D-261128-421, TURNALERTB-SEC-04, TA-B-OPUS-13). A room left with no row keeps one Leave that dominates each of its Opens, the one with the highest `seq`, then `at`, then key, so every tab keeps the same one, and an Open made before it that lands late still loses to it. The 100 rooms left last keep their row records too, which say none, so a late PUT's record beside them reads unknown. Past 1,000 such rooms, the rooms left longest ago go whole, so storage stays bounded. A room whose row may be there is kept until a DELETE answers, and a room with an Open that no Leave dominates is decided by the tie and kept whole.
- **Every request is marked before it goes** (D-261128-422, TURNALERTB-SOL-09). A tab that closes leaves its PUT or DELETE on its way to the server, where it can land after another tab's request for the same room. Each PUT and DELETE first writes a row record `{"endpoint":"","sent":true}`, which reads as unknown. Its answer replaces the records its tab had seen, but another tab's mark less than a minute old stays beside it, since that request may still land after it. While the mark stays, the row reads unknown, so each room open sends the room's request again, and the first answer more than a minute after the mark replaces it. A mark whose own tab answers goes with that answer, so the other tabs then read the answers alone. A request that fails leaves its mark as a plain unknown. A server-side revision would close this fully, and is not taken, since it changes the routes.
- **A player's room open lists the room whatever the switch says** (D-261128-423, TURNALERTB-SOL-10). The switch's line reads "On for every room you play in on this device", so a room opened while the switch is off, then turned on from a DM's page, is stored with the rest. With the switch off the room open still sends nothing.
- **What the model runs** (D-261128-424, TURNALERTB-SOL-11). A quarter of the late runs move the clock on by a millisecond at each action, the work's writes between actions sharing it, and there a later tap off or Leave must decide from a tab however far behind. In every plain and late run, a tap, Open or Leave made after its tab received every earlier write must decide, whatever the clock does. A tab can close as it sends a PUT, and a closed tab's requests reach the server only as the run settles, after what the open tabs sent. The person's room open after such a close comes a minute past the latest moment the clock read, with the server answering well. The settling fails past 5,000 steps, over ten times the most a run that settles has taken, so a run that would never settle fails with its seed and frees the process. The suite fails unless the runs make a later tap off and a later Leave in a tab behind, a tap after every earlier write with the clock standing still or stepping back, a DELETE beside another tab's mark, and a PUT that lands after a DELETE sent after it.

**Review round 7.** Rounds 5 and 6 kept the person's intent as records in Web Storage, ordered by stamps, because Web Storage gives no order across tabs, and the server applied enrollments and cancellations in the order they arrived. Every remaining finding was one of those two, so this round replaces both at the root. The bullets of rounds 4 to 6 about records, stamps, pruning and marks describe what it replaced.

- **Intent in IndexedDB** (D-261129-430, TURNALERTB-SOL-01, SEC-01, SOL-12). The switch's newest tap, each room's newest Open or Leave with its row, and the endpoint record live in one IndexedDB store, one record each. Each of the person's actions is one readwrite transaction, begun in the tap or room open handler, that reads the store's counter and writes `seq = counter + 1` with its record. Readwrite transactions over one store run one at a time in the order they were begun and read what the ones before them committed, so the last record written is the newest, in the order the browser received the actions, with no clock. The database opens as the page loads, a transaction asked before it opens waits its turn, and a page whose connection is closed opens it again. Other tabs hear of a change on a BroadcastChannel after it commits and follow it under the lock. The switch shows what the store says, and `raccoon.turnAlerts` stays only as its mirror. A tap on holds its Web Lock until its turning on ends. At most 1,000 rooms are kept, the rooms left longest ago dropped past it, never one whose row may be there, and at most 100 are listed.
- **The server keeps each room's order** (D-261129-431, TURNALERTB-SOL-09). A room's PUT carries the seq of the intent it serves and the seq the device drew as it took up its endpoint, and a DELETE the seq of the Leave or tap off that made the room unwanted, each under the store's epoch. The server applies a PUT only above any tombstone, raises the row's order to the larger of the two, and takes the endpoint only from a newer gen. A DELETE applies above the row's order and leaves a tombstone. So a PUT from a tab long closed, landing after the Forget that should have ended it, changes nothing, however late it lands, and a PUT under an old endpoint never puts the row back on it. Section 4.2 has the rules.
- **Epochs** (D-261129-432). A store's epoch is the time it was made, then random characters, so epochs compare as text in the order they were made, and the server keeps each session's highest. A browser that evicted its store, or a page in its memory, starts a new epoch from its clock, so the device is never silenced by orders it can no longer reach. A request under a lower epoch is refused with `409 turn_alerts_epoch` and the server's epoch. The tab reads its store again, moves it above that epoch unless another tab already has, and sends once more, so a Leave always lands. A request from a closed tab never sends again, so a late one from an old store stays refused, and a store made after the clock stepped back mends at its first request.
- **Only changes that matter wake other tabs** (D-261129-434, TA-B-OPUS-14): a change of the switch, or of a room while the device has ever tapped the switch or holds an endpoint.
- **A stale PUT from before a kick is harmless** (D-261129-433). After the kick it finds no player grant. After a rejoin, the room open's newer Open outranks it, and with the switch off it names an endpoint already unsubscribed, which dies at the push service's 410.
- **A subscription the store does not know is made anew** (D-261129-435), as after the browser evicted the store, and never named as `replaces`, so the lost store's rows die with it. **A DELETE marks its row unknown before it goes** (D-261129-436), so a tab closed before the answer leaves the room to be PUT again.
- **What the model runs** (D-261129-437). One shared fake IndexedDB whose transactions run in the order begun, requests that reach the server at steps of their own and so in any order, tabs that close with requests on the wire, the server's order guard and epochs, eviction, a clock stepped back before a new store, and pages whose IndexedDB is blocked, checked at quiescence against the person's own order of actions.
- **Limits** (D-261129-432, 438, 439). Two stores at once, as where IndexedDB fails in one tab only, take turns, the last to send winning between them, so a page in its memory can list again a room the other store left. Where IndexedDB is blocked in every tab, intent lasts only for the page's life. A lost store's request still on the wire wins over the next store's when the clock stepped back by more than the time between their creation, and the room gets no alerts until its next PUT.

**Review round 8.** One failed IndexedDB transaction moved a page for good to an empty store in its memory, and its next room open turned alerts off for the whole browser (TA-B-OPUS-15). A store in a page's memory was also a second history that could undo an Off made in the shared one (TURNALERTB-SOL-01). This round removes it: a page works with the shared store or changes nothing.

- **Fail closed** (D-261129-450). The store is `loading` while IndexedDB opens, `ready`, `failed` after an open that took more than 5 s or a reopen that failed, or `blocked` where IndexedDB will not open at all. A failed transaction or a closed connection has the page open IndexedDB again. A read is asked once more then, and a write never is. A page whose store is not ready changes no intent, sends no request, moves no epoch and runs no cleanup, so the server's rows and the browser's subscription stay as they were and alerts keep coming as before. A room open, any action and the journal's timer try a failed store again. This removes D-261129-432's two-stores limit and TA-B-OPUS-16.
- **A journal of Leaves and Offs** (D-261129-451, TA-B-OPUS-17). A Leave, Forget or Off the store cannot take goes to a journal in the page's memory and localStorage, which every tab and the next page load share. Each entry becomes a new record the moment the store works, at a page load (Home included, where Leave room lands), at any action, when the store's status turns ready, or every 5 s, and the left rooms' DELETEs then go. An On or an Open is never journaled. A journaled Leave committed after a later Open in a healthy tab leaves the room unlisted, which is the privacy direction and accepted.
- **Off works with no store** (D-261129-452, TA-B-OPUS-18). It unsubscribes the browser with no request, so every row dies at its 410, journals the Off, and the switch reads off. Only On needs the store.
- **Taps only on an open store** (D-261129-453, TURNALERTB-SOL-14). A tap made before the store opened waited for the connection and took its order only then, so a later Off in another tab could commit first. The switch now takes no tap while the store loads or reopens, and a tap whose write failed says so and is never written later on its own.
- **An Open that waited** (D-261129-454). A room open while the store loads writes its Open once the store is ready, as the person having the room on screen then, only while that page still shows the room and is visible. Hidden, it waits for the page to show. Gone or on another room, it writes nothing. A Forget waits for the store the same way, then journals where it cannot save.
- **A fresh store revokes what it does not know** (D-261129-455, TURNALERTB-SOL-13). A store IndexedDB made empty, by onupgradeneeded or as an object store with no meta record, revokes a browser subscription it does not know before its first request of any kind, under the lock, so it never takes one a sibling tab just stored. It replaces the round 7 drop of an unknown subscription, with no tap off and no DELETE. D-261129-439 now reads: the late request of a lost store misses alerts until the next PUT and never sends unwanted ones.
- **A Leave not saved says so** (D-261129-456). Home shows the notice of section 1 until it is left. The journal keeps the Leave meanwhile.
- **What the model runs** (D-261129-458). The real store over a fake IndexedDB with a journal shared as localStorage is, held opens, transient and permanent failures, evictions that close every connection, blocked tabs, and pending Opens shown or not. It also checks that no request leaves a tab whose store is not ready and that no epoch moves while storage is broken. In inverted runs it relaxes only "every listed room has a live row".
- **Found while building it** (D-261129-457). The journal reads localStorage alone wherever localStorage took an entry, so one another tab committed never comes back from a page's own copy to undo a newer On. Each time the store opens again after its first, the page follows it as for another tab's change, so a tab that does nothing after an eviction still drops the switch the lost store had, and a revoke wakes the other tabs. A call the eviction overtook writes nothing into the new store: each store has an id of its own, kept through new epochs, and a call's writes go only into the store it began on, while the person's own taps, Opens and Leaves go into whichever is current. So the lost store's endpoint, rows and subscription never become the new store's, and the new store revokes the subscription. A turning on or a follow so overtaken also makes no subscription and drops the one it made, since the new store holds no tap that would: a call reads the store again before it subscribes, and adopts an endpoint only while the switch wants on. A newer tap on keeps the older tap's lock held until its own write saved, so a sibling never ends the older tap as abandoned while it still turns on. A failed Off sends nothing, so it unsubscribes and journals even when its call's revoke cannot read the store. A tap's or a room open's failed write is handled at once, never left as an unhandled rejection while the lock waits. A store that fails inside a call never reads as the browser refusing a subscription, so it turns nothing off. The switch's display follows another tab's change from what localStorage holds when the event arrives, not the event's own value, which can be older than this page's last write. A fresh store's revoke looks again after each unsubscribe, as the worker can renew the subscription meanwhile, and a follow is joined only until it takes the lock, so one bound to a store the browser has since replaced never stands in for a follow of the new one.

**Review round 9.** The journal could lose an entry to two tabs' writes, and several failures read as success or absence on a path that adds alerts. This round fixes the journal and applies one rule to every catch.

- **One key per journal entry** (D-261129-460, TURNALERTB-SOL-15, SEC-05, TA-B-OPUS-20). Adding an entry is one write of its own key, and removing deletes only the committed entries' own keys, so no tab's write drops another's. A journal localStorage cannot read is not an empty one: it may hold another tab's Off (TURNALERTB-SOL-16).
- **A failure never adds alerts, and never stops a removal** (D-261129-461, 462, TA-B-OPUS-23). A step that fails stops anything that would add alerts: a subscribe, a PUT, or a guard such as `fresh` cleared. So a journal that cannot commit or be read (TURNALERTB-SEC-06, SOL-16), and a fresh store's revoke whose registration or subscription lookup fails (TURNALERTB-SOL-13), stop the call before it sends, keep the journal, and leave `fresh` set. A journaled Off still drops the subscription here. A failed step on the way to removing alerts counts as "may be there": a switch off or a Forget whose lookup fails still sends its DELETE, which the server's order makes safe, and the local unsubscribe is tried again at the next call. A failure that keeps alerts from being stored shows on the switch, as the failed store's line or "This browser didn't save the change. Try again.", never in silence (D-261129-464). D-261129-463 lists each catch in the controller, the store and the journal, and what it does.
- **Focus after the Off** (D-261129-465, TA-B-OPUS-19). The shared Switch has an `aria-disabled` mode: focusable, taps and keys ignored, the disabled look. The group uses it wherever the store cannot turn the switch on.
- **The failed line by the switch's state** (D-261129-466, TA-B-OPUS-22): off, "This page can't reach this browser's site data. Reload the page to turn alerts on.", and on, "This page can't reach this browser's site data. You can still turn alerts off. Reload the page to change anything else."
- **A stated limit** (D-261129-467, TA-B-OPUS-21). An Off kept in a tab's memory alone, where its localStorage fails too, commits when that tab's store works again, and can undo an On made since in a healthy tab. It errs toward no alerts, and the switch shows it.

**Lane D, operations and docs.**

- **Squid.** `push_hosts` is its own `dstdomain` ACL with its own `http_access allow strict_port push_hosts` line after the strict hosts line, so removing the push services never touches the searches' list. docker/squid.conf parses under the pinned squid image (`squid -k parse` reports no error).
- **Compose and env.** `TURN_ALERTS` is passed to the `raccoon` service in docker-compose.server.yml, and selfhost/compose.yml and selfhost/env.example are regenerated by `pnpm selfhost`. The env example's comment names the origin and key the boot demands.
- **Docs.** docs/self-hosting.md gains a "Turn alerts" subsection after the numbered deploy steps, and an update note under "Since v0.5.0". There is no format step, so no rule 15 bullet applies. docs/operations.md describes the log lines by what they hold, since the sender's exact words belong to the server lane. After review round 1 it names `turn alert dropped` and its reasons (TA-B-OPUS-03).
- **design.md.** Sections 10.6, 14.5, 15.3, 15.5 and 16.1 name the push hosts, the worker, the `push_hosts` ACL, the `TURN_ALERTS` row and the new table.
