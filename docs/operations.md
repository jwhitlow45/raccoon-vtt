# Operations

Running a RaccoonVTT server day to day: the admin commands, the admin page,
the logs, and changing the database password. Installing, updating and
backing up a server are in [self-hosting.md](self-hosting.md), where
[Sizing](self-hosting.md#sizing) says how much disk the backups need.

The commands here are written for a server that builds its own image, with
`-f docker-compose.server.yml`. On a server that runs the published image,
leave that out, as
[Make your group's room](self-hosting.md#4-make-your-groups-room) says.

## Admin commands

All of them run inside the app container:

```bash
docker compose -f docker-compose.server.yml exec raccoon node scripts/admin.ts help
```

| Command | What it does |
| --- | --- |
| `list-rooms` | every room with its last activity and size |
| `create-room <name> <dmName>` | a new room, bypassing the creation limits. Prints the password, the player link and the DM link |
| `pin <roomId>` / `unpin <roomId>` | a pinned room is never unloaded to make space |
| `dm-link <roomId>` | replaces the DM link and prints the new one. Every DM device is signed out. Use it when every DM device and the link are lost |
| `import <file.zip> [dmName]` | restores a room export, for exports too big for the site's 95 MB upload limit |
| `hash-password` | makes the `ADMIN_PASSWORD_HASH` line that turns on the admin page (below) |

Room IDs work with or without the dash.

To import an export, copy it onto the asset volume first, import it, then
delete the copy:

```bash
docker compose -f docker-compose.server.yml exec raccoon mkdir -p /data/assets/import
docker compose -f docker-compose.server.yml cp ./room-export.zip raccoon:/data/assets/import/room-export.zip
docker compose -f docker-compose.server.yml exec raccoon node scripts/admin.ts import /data/assets/import/room-export.zip "Dana"
docker compose -f docker-compose.server.yml exec raccoon rm /data/assets/import/room-export.zip
```

The import makes a new room with a new ID, a new player password and a new
DM link, and prints them with the player link. It uses a temporary folder of
its own, and it decodes its images one at a time with the site's own
uploads, never beside one, so it is safe to run while the site is in use.
While the site decodes an upload, the import waits for it, and if it waits
too long it stops and says the server is busy: run it again. It stops the
same way, making no room, when the server has too little memory free to
read one of its images at the time and a quieter server would have more,
rather than restore the room without that image. It names the image it
stopped at. An image too large for what the server would give a decode at
rest, beside the import's own process and whatever else shares the server's
memory limit, is left out instead, and the room is restored without it. A
server that has run a long time can hold more memory than one at rest, and
then the import stops at such an image every time. If it names the same
image on every run, restart the server when no one is playing and run the
import again soon after:

```bash
docker compose -f docker-compose.server.yml restart raccoon
docker compose -f docker-compose.server.yml cp ./room-export.zip raccoon:/data/assets/import/room-export.zip
docker compose -f docker-compose.server.yml exec raccoon node scripts/admin.ts import /data/assets/import/room-export.zip "Dana"
docker compose -f docker-compose.server.yml exec raccoon rm /data/assets/import/room-export.zip
```

The import then reads the image or leaves it out.

## Admin page

The page at `https://<your host>/admin` lists every room with its size,
images, last activity and whether it is loaded, shows the storage the server
uses and the last backups, and pins, unpins or deletes rooms. It never shows
what is in a room and cannot enter one. It is off until the server has an
admin password: without one, `/admin` is the not-found page.

To turn it on:

1. Make the password's hash. It asks for a password of 16 or more
   characters twice, without showing it, or makes one when you press Enter:

   ```bash
   cd ~/raccoon-vtt
   docker compose -f docker-compose.server.yml run --rm --no-deps raccoon node scripts/admin.ts hash-password
   ```

2. Open `.env` in an editor and paste the line it printed, as it is. It
   looks like `ADMIN_PASSWORD_HASH='$argon2id$v=19$...'`. The single quotes
   keep Compose from reading the `$` signs as variables.
3. Restart the app with the new setting:

   ```bash
   docker compose -f docker-compose.server.yml up -d
   ```

4. Open `https://<your host>/admin` and sign in. A session lasts 12 hours.

Five wrong passwords from one address close the login to it for a while,
and 50 from anywhere in an hour close it for an hour. The CLI always works.
Changing the hash signs every admin out. To turn the page off, delete the
line from `.env` and run `docker compose -f docker-compose.server.yml up -d`
again.

Deleting a room there is the same as the DM's delete: its players are sent
out at once, and its images go too unless another room uses them.

## Logs

```bash
docker compose -f docker-compose.server.yml logs -f raccoon
docker compose -f docker-compose.server.yml logs egress
docker compose -f docker-compose.server.yml logs backup
```

The backup log has one line per run, `good` or why it was not.

The egress log lists every outbound destination the app asked for, allowed
(`TCP_TUNNEL`) or refused (`TCP_DENIED`). The pairs of
`error:transaction-end-before-headers` lines from 127.0.0.1 every 30 seconds
are its health check. Containers use Docker's `local` log driver, which
rotates on its own.

### Refused batches

Postgres can refuse a batch of changes for what it holds, such as text it
cannot store. The `raccoon` log names such a refusal by its SQLSTATE `code`
and where it failed (`table`, `column` and `constraint`, the parts of the
batch in `pieces`, and the change types in `kinds`), never by the text that
was refused, so its lines are safe to paste into a bug report. `count` is the
room's refused batches since the server started, which `/api/admin/rooms`
gives as `refusedBatches`.

- **`batch refused by the database, reloading the room`.** The room recovered
  by itself. The change Postgres refused was turned down for the member who
  sent it (`memberIds`), every device reconnected once, and everyone else's
  changes landed. `dropped` counts the batches and changes sent again.
  Nothing needs doing, though a line that keeps coming back points at a bug
  worth reporting.
- **`batch refused by the database, retrying: <reason>`.** The room waits,
  with its changes pending on the devices, `/healthz` reading `degraded` and
  nothing lost. The reason says why it did not reload: `no member's change to
  refuse` (only the server's own steps failed), `the same refusal from two
  senders` (it looks like a bug in the build rather than one member's
  change), `reload bound reached` (the room already reloaded 5 times in 10
  minutes) or `refusal list full`. A fixed build ends the wait, and a restart
  also ends the last two. Report it with the line's `code`, `table` and
  `kinds`.
- **`batch refused by the database, probe ended`.** A warning: the probe that
  looks for the refused change met another error or its 5 second limit, which
  `err` names, so the batch retries and is probed again when it is refused
  again.
- **`batch commit keeps failing`.** A batch's commit failed 10 times in a
  row, about 28 seconds, whatever the reason, and `code` names the error.
  When a `batch refused by the database, retrying` line for the room came
  first, this is the same batch still waiting, so its reason says what to do.
  Otherwise check the line's `code` and any probe warning above. A content
  failure whose probes ended or found no culprit also reaches this line, so
  a missing retry line does not clear the batch. A `code` for a lost
  database connection means to check that the database is up and has free
  disk.
- **`player's ops refused for 10 minutes: 3 reloads`.** One player's changes
  caused 3 reloads in 10 minutes, so the room refuses all of theirs for 10
  minutes. A warning, `op refused: the database refused it before`, is logged
  each time a device sends a refused change again after the reload.

### Turn alerts

With `TURN_ALERTS=1`, the `raccoon` log has a line for each push it sends,
with the room ID, the push service's host and the answer's status. A line
never holds an endpoint, a key, a token or a message, so it is safe to paste
into a bug report. The log also shows:

- **A row of refusals.** A push service that answers 401 or 403 to one device
  is logged as a warning, at most once an hour for each host. A single device
  can cause it, since anyone who can join a room can offer a subscription made
  under another key, and the server backs that device off alone. The same
  answer from devices that worked before is the server's own fault. Then the
  server backs the whole host off, for 15 minutes first and up to an hour if
  it repeats.
- **Pushes that never leave.** The egress log shows `TCP_DENIED` for a push
  host when `push_hosts` in docker/squid.conf lacks it, or when squid was not
  restarted after an update. The `raccoon` log's `turn alert sent` line for
  that host then shows status `failed`, not an HTTP status. Run
  `docker compose -f docker-compose.server.yml restart egress`.
- **A push dropped.** The line `turn alert dropped` names the room and its
  `reason`: `late`, `queue full` or `rate limit`, the last with the push
  host. An alert is made 5 seconds after the turn passes, and one still
  unsent 30 seconds after that, 35 seconds after the turn passed, is dropped
  as late. A dropped alert is never held for later, since a late "Your turn"
  is worse than none.

After a rollback to a build older than turn alerts, phones that turned alerts
on keep a small service worker. It answers no request, and the older server
sends no pushes, so nothing shows and nothing needs doing. The worker goes
away when a player opens a room on a build whose `TURN_ALERTS` is off, or
when the player clears the site's data.

## Changing the database password

Postgres reads `POSTGRES_PASSWORD` only when it creates the database, so
changing `.env` alone breaks the app's login. Change it in postgres first:

```bash
docker compose -f docker-compose.server.yml exec postgres psql -U raccoon -d raccoon -c '\password raccoon'
```

Then put the same value in `.env` as `POSTGRES_PASSWORD` and restart the app:

```bash
docker compose -f docker-compose.server.yml up -d raccoon
```
