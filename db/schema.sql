-- raccoon-vtt schema. server/db.ts runs this whole file on the first
-- connection after boot, so every statement must be idempotent: `if not
-- exists` everywhere, and a new column goes in as its own `alter table ...
-- add column if not exists` rather than an edit to a create statement above,
-- because an existing database never re-runs a create.
--
-- Room state itself is not modelled here. It lives as a jsonb snapshot plus
-- an op log (design section 16), validated by the shared zod schemas, so the
-- game's data model can change without a migration.

create table if not exists rooms (
  id text primary key,                         -- Crockford base32, 8 chars
  name text not null,
  player_pw_hash text not null,                -- argon2id PHC string
  player_epoch int not null default 1,
  dm_key_hash bytea not null,                  -- sha256 of the DM key
  dm_epoch int not null default 1,
  created_ip text,
  created_at timestamptz not null default now(),
  last_active_at timestamptz not null default now(),
  read_only boolean not null default false,
  pinned boolean not null default false         -- never unloaded to make space (admin pin)
);
create table if not exists room_snapshots (
  room_id text primary key references rooms on delete cascade,
  seq bigint not null,
  state jsonb not null,
  schema_version int not null,
  written_at timestamptz not null default now()
);
create table if not exists room_ops (
  room_id text not null references rooms on delete cascade,
  seq bigint not null,
  at timestamptz not null,                     -- the envelope time the reducer saw
  actor_member_id text not null,
  actor_role text not null,
  op jsonb not null,
  op_version int not null,
  primary key (room_id, seq)
);
create table if not exists client_watermarks (
  room_id text not null references rooms on delete cascade,
  session_id uuid not null,
  client_id text not null,
  n bigint not null,
  updated_at timestamptz not null default now(),
  primary key (room_id, session_id, client_id)
);
create table if not exists room_log (
  room_id text not null references rooms on delete cascade,
  id text not null,                            -- "<seq>:<index>", so replay inserts are idempotent
  at timestamptz not null,
  entry jsonb not null,
  primary key (room_id, id)
);
create table if not exists sessions (
  id uuid primary key,
  token_hash bytea not null unique,
  user_agent text,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create table if not exists grants (
  session_id uuid not null references sessions on delete cascade,
  room_id text not null references rooms on delete cascade,
  member_id text not null,
  role text not null check (role in ('dm', 'player')),
  epoch int not null,
  created_at timestamptz not null default now(),
  primary key (session_id, room_id)
);
create table if not exists dm_invites (
  token_hash bytea primary key,
  room_id text not null references rooms on delete cascade,
  created_by_session uuid not null,             -- revoking that DM device deletes its unused invites
  dm_epoch int not null,
  expires_at timestamptz not null,
  used_at timestamptz
);
create table if not exists assets (
  id uuid primary key,                         -- random UUIDv4, never time-ordered
  room_id text not null references rooms on delete cascade,
  sha256 bytea not null,
  kind text not null check (kind in ('map', 'token', 'handout')),
  pipeline int not null,
  width int not null, height int not null,     -- canonical (full variant) size
  bytes bigint not null,
  variants text[] not null,
  created_at timestamptz not null default now(),
  unique (room_id, sha256, kind)
);
create index if not exists assets_file on assets (sha256, kind, pipeline);
create table if not exists asset_uploaders (
  asset_id uuid not null references assets on delete cascade,
  member_id text not null,
  primary key (asset_id, member_id)
);
create table if not exists search_cache (q text primary key, results jsonb not null, fetched_at timestamptz not null);
create table if not exists search_usage (bucket text primary key, count int not null);
  -- 'r:<room>:2026-10', 'ip:<ip>:2026-10-12'; the global count comes from SerpApi's Account API
create table if not exists rate_events (key text not null, at timestamptz not null);
create index if not exists rate_events_key_at on rate_events (key, at);
-- Every member that has ever held a DM grant in a room. "Continue as" refuses
-- them (design 10.2), so a member that stopped being a DM cannot be taken
-- over with the player password to read the whispers it had as DM. A row is
-- never deleted while its room lives. The insert backfills grants that
-- predate this table, and does nothing once they are in.
create table if not exists room_dm_members (
  room_id text not null references rooms on delete cascade,
  member_id text not null,
  primary key (room_id, member_id)
);
insert into room_dm_members (room_id, member_id)
  select distinct room_id, member_id from grants where role = 'dm'
  on conflict do nothing;
-- The player password under AES-256-GCM with ROOM_SECRET_KEY, beside its
-- argon2 hash, so the DM can show the player link at any time (design 10.2,
-- server/auth/playerSecret.ts). Null for a room whose password was set
-- before this column existed: its DM changes the password once to get it.
alter table rooms add column if not exists player_pw_sealed bytea;
-- A memory measure the stored room still owes (server/rooms/actor.ts load): set
-- where the measure of every memory layer failed, so each load measures again
-- until one commit's map step measures every layer.
alter table room_snapshots add column if not exists caps_pending boolean not null default false;
-- Scene thumbnails (v1 wave 3) are assets of their own kind. The check on
-- the kind is replaced here rather than edited above, since an existing
-- database never re-runs a create. It is replaced only while it lacks the
-- new kind, so a boot does not re-check every asset row each time, and the
-- new check accepts every row the old one did.
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'assets'::regclass and conname = 'assets_kind_check' and pg_get_constraintdef(oid) like '%''thumb''%'
  ) then
    alter table assets drop constraint if exists assets_kind_check,
      add constraint assets_kind_check check (kind in ('map', 'token', 'handout', 'thumb'));
  end if;
end $$;
-- Wave 5 (docs/design/design-v1-dm-tools.md 2.3), each step idempotent as the thumb
-- kind's was.
--
-- A session's purpose: 'room' for a browser's session in rooms, 'display' for
-- a table display's (section 3.1). The server decides by the purpose, never
-- by the cookie a token arrived in, so every ordinary route treats a display
-- session as no session at all. Every existing row is a room session.
alter table sessions add column if not exists purpose text not null default 'room' check (purpose in ('room', 'display'));
-- A table display holds a grant of its own role, whose member id is
-- 'display:<12 random characters>', an id no member can have.
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'grants'::regclass and conname = 'grants_role_check' and pg_get_constraintdef(oid) like '%''display''%'
  ) then
    alter table grants drop constraint if exists grants_role_check,
      add constraint grants_role_check check (role in ('dm', 'player', 'display'));
  end if;
end $$;
-- One-time codes that pair a table display with a room (section 3.1): 10
-- Crockford base32 characters, stored only as their sha256, valid 10
-- minutes, once. A change of the player password (player_epoch) voids them.
create table if not exists display_codes (
  token_hash bytea primary key,
  room_id text not null references rooms on delete cascade,
  created_by_session uuid not null,            -- the DM device that minted it
  player_epoch int not null,
  expires_at timestamptz not null,
  used_at timestamptz
);
create index if not exists display_codes_room on display_codes (room_id, expires_at);
-- The admin page's sessions (section 3.18). They are not room sessions and
-- hold no grants. Only the sha256 of the cookie's 32 random bytes is kept,
-- with a fingerprint of the ADMIN_PASSWORD_HASH it was made under, so a
-- changed hash ends every admin session. 12 hours, never extended.
create table if not exists admin_sessions (
  token_hash bytea primary key,
  password_fingerprint bytea not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
-- What the backup service did (section 3.17), for the admin page. Only a log:
-- the completion records on the backups volume are the only truth for
-- retention, each run rebuilds these rows from them, and the dumps leave this
-- table out. This file is the table's only definition, so backup.sh holds
-- none of its own.
create table if not exists backup_runs (
  id text primary key,                          -- the run id in its file names
  started_at timestamptz not null,
  finished_at timestamptz,
  outcome text not null check (outcome in ('running', 'good', 'partial', 'failed', 'gone')),
  dump text,                                    -- the dump's file name
  dump_bytes bigint,
  images_copied int,
  error text
);
create index if not exists backup_runs_started on backup_runs (started_at);
-- Image cleanup (section 3.19): since when a row's image has not been named
-- by its room's state, for scene thumbnails, which cleanup deletes a day
-- after they stop being used. Null while in use.
alter table assets add column if not exists unused_since timestamptz;
-- An Openverse image's credit (section 3.13), from the cached search result
-- and never from a client: shared/protocol.ts assetCreditSchema. Null for
-- every other image.
alter table assets add column if not exists credit jsonb;
-- When each member added an image, by upload or starter pick, which a
-- player's library lists by. The row's own created_at is when the room
-- first held the bytes, so listing a player's reused upload or pick by it
-- placed it among older images and told the player the room held it
-- already. Rows from before the column take their image's created_at,
-- which the update finds none left to fill on every start after the first.
alter table asset_uploaders add column if not exists added_at timestamptz;
alter table asset_uploaders alter column added_at set default now();
update asset_uploaders u set added_at = a.created_at from assets a where u.asset_id = a.id and u.added_at is null;
alter table asset_uploaders alter column added_at set not null;
-- Wave 7 (docs/design/design-v1-dice.md 1.2): the receipt of every admitted op
-- that rolls or applies, by member, client tag and batch part, written in
-- the same transaction as the batch that settles it. It holds the outcome
-- alone (committed with the op's seq, or refused with the words), never the
-- result, which the log rows the seq names hold and the archive may prune.
-- The room actor holds every row younger than 24 hours in memory, so the
-- primary key starting with the room keeps one member's tag from ever
-- meeting another's. Each row is kept 7 days from its own time: the daily
-- sweep deletes rows older than that by more than an hour.
create table if not exists roll_receipts (
  room_id text not null references rooms on delete cascade,
  member_id text not null,
  tag text not null,
  part int not null,
  state text not null check (state in ('committed', 'refused')),
  seq bigint,
  code text,
  message text,
  at timestamptz not null,
  primary key (room_id, member_id, tag, part)
);
create index if not exists roll_receipts_room_at on roll_receipts (room_id, at);
-- A receipt whose tag was used again after its 24 hours. The batch that
-- replaces it in roll_receipts copies the old row here first, in the same
-- transaction, so the lookup still finds each receipt by its own time.
-- Rows are only added, and the daily sweep deletes them by time as it does
-- roll_receipts. Keyed by the receipt's key and time, so a batch written
-- again adds nothing.
create table if not exists roll_receipts_retired (
  room_id text not null references rooms on delete cascade,
  member_id text not null,
  tag text not null,
  part int not null,
  state text not null check (state in ('committed', 'refused')),
  seq bigint,
  code text,
  message text,
  at timestamptz not null,
  primary key (room_id, member_id, tag, part, at)
);
create index if not exists roll_receipts_retired_at on roll_receipts_retired (at);
-- A starter pick's work key, `<pack>/<work>` (docs/design/design-v1-starter-art.md
-- 5), set by the server from its own catalog. Such a row stays out of the
-- room's storage quota. Null for every upload.
alter table assets add column if not exists starter text;
-- The log archive's reading metadata (log history, server stage B). The
-- entry stays the authority: these say only which readers a row is a
-- candidate for, and every read still projects the entry for its reader.
--
-- A row's op seq and line number, numeric, set together with every one of
-- its access rows in one statement (server/rooms/persistence.ts
-- archiveLines and completeLines), so a non-null seq means the row's
-- metadata is complete. Null for a row written before these columns, by an
-- older server, or under an id the metadata cannot hold. No default, so
-- adding them rewrites no row.
alter table room_log add column if not exists seq bigint;
alter table room_log add column if not exists line_no integer;
-- Which readers a row is for: the shared and DM streams (member ''), a
-- party copy's one reader, and each of a whisper's sender and recipients.
-- A reader's page reads its few streams by this key, so rows it may not
-- read cost it nothing. Created empty here: the server fills it as it
-- writes, and a background job fills it for older rows after boot
-- (server/rooms/logHistoryMigration.ts), never this file, which must stay
-- quick on a database with a large archive.
create table if not exists room_log_access (
  room_id text not null,
  stream text not null check (stream in ('shared', 'dm', 'party', 'whisper')),
  member_id text not null,
  seq bigint not null,
  line_no integer not null,
  id text not null,
  primary key (room_id, stream, member_id, seq, line_no),
  foreign key (room_id, id) references room_log (room_id, id) on delete cascade
);
-- For the cascade from room_log: a room's deletion removes each archive
-- row's access rows by this key, not by a scan of the room's. The id leads,
-- so the index is no use to a read of a room's stream: led by room_id, a
-- planner whose statistics predate a room's rows took it for those reads
-- and sorted the whole room's access rows for each one.
create index if not exists room_log_access_source on room_log_access (id, room_id);
-- The partial index on room_log (room_id) where seq is null, which finds a
-- room's incomplete rows, is built after boot with create index
-- concurrently, which cannot run here (logHistoryMigration.ts).
-- The seq an imported room starts at: the file's lines keep their ops' seqs,
-- up to this one (server/rooms/remap.ts), so a load can tell which lines of
-- its log the import brought (persistence.ts loadRoom). Null for a room made
-- here, and for one imported before imports kept seqs, whose imported lines
-- are all at seq 0.
alter table rooms add column if not exists imported_seq bigint;
-- Join requests (docs/design/design-v1-join-requests.md 5.1). How new devices
-- join: with the player password, with it or by asking a DM, or only by
-- asking. Access data beside player_pw_hash, never room state or an export.
alter table rooms add column if not exists join_mode text not null default 'password'
  check (join_mode in ('password', 'ask', 'ask_only'));
-- In Only by asking, the real hash waits here and player_pw_hash holds the
-- sentinel 'ask-only', which is no PHC string, so every build's password
-- check, an older one's too, reads every password as wrong. Null otherwise.
alter table rooms add column if not exists player_pw_hash_held text;
-- An older build changing the password of an Only by asking room writes a
-- real hash over the sentinel. Coming forward keeps that password and
-- closes password joins again.
update rooms set player_pw_hash_held = player_pw_hash, player_pw_hash = 'ask-only'
  where join_mode = 'ask_only' and player_pw_hash <> 'ask-only';
-- Ask tokens: the identity of a device with no room session that asked to
-- join, made only once its ask was admitted, alive an hour after its latest
-- ask. Never in sessions, so the request limiter and older builds read one
-- as an unknown cookie. Promotion moves the row into sessions with the same
-- id and token hash (server/auth/askSessions.ts). The hourly cleanup
-- deletes expired rows.
create table if not exists ask_sessions (
  id uuid primary key,
  token_hash bytea not null unique,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
-- Animated maps (docs/design/design-v1-animated-maps.md 9.1). A video is an
-- asset of its own kind, the check on the kind replaced only while it lacks
-- the new kind, as the thumb kind's was. `media` is a video's container,
-- webm or mp4, which names its file and its Content-Type. `video` holds what
-- its header check found apart from the size and container, with camelCase
-- keys: { video, audio?, fps, durationMs, kbps, audioChannels?, audioHz? }.
-- Both are null for an image and set for every video, which the last check
-- holds. It is added once, so a boot does not re-check every row each time.
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'assets'::regclass and conname = 'assets_kind_check' and pg_get_constraintdef(oid) like '%''video''%'
  ) then
    alter table assets drop constraint if exists assets_kind_check,
      add constraint assets_kind_check check (kind in ('map', 'token', 'handout', 'thumb', 'video'));
  end if;
end $$;
alter table assets add column if not exists media text check (media in ('webm', 'mp4'));
alter table assets add column if not exists video jsonb;
-- Not while the sound step's rule below holds, which replaced this one.
do $$
begin
  if not exists (select 1 from pg_constraint where conrelid = 'assets'::regclass and conname in ('assets_video_media', 'assets_media_facts')) then
    alter table assets add constraint assets_video_media
      check ((kind = 'video') = (media is not null) and (kind = 'video') = (video is not null));
  end if;
end $$;
-- Synced music and sound (docs/design/design-v1-music.md 7.2). A sound is an
-- asset of its own kind, its `media` mp3 and its `audio` what the frame walk
-- found, with camelCase keys: { ms, channels, kbps }. One rule ties each
-- kind to its columns, replacing animated maps' (assets_video_media) and the
-- media column's own check, which knew no mp3: a video has a container and
-- facts, a sound mp3 and facts, an image neither. Each step runs only while
-- its constraint lacks the new kind or rule, so a boot does not re-check
-- every row each time.
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'assets'::regclass and conname = 'assets_kind_check' and pg_get_constraintdef(oid) like '%''sound''%'
  ) then
    alter table assets drop constraint if exists assets_kind_check,
      add constraint assets_kind_check check (kind in ('map', 'token', 'handout', 'thumb', 'video', 'sound'));
  end if;
end $$;
alter table assets add column if not exists audio jsonb;
do $$
begin
  if not exists (select 1 from pg_constraint where conrelid = 'assets'::regclass and conname = 'assets_media_facts') then
    alter table assets drop constraint if exists assets_media_check,
      drop constraint if exists assets_video_media,
      add constraint assets_media_facts check (
        case kind
          when 'video' then media is not null and media in ('webm', 'mp4') and video is not null and audio is null
          when 'sound' then media is not null and media = 'mp3' and audio is not null and video is null
          else media is null and video is null and audio is null
        end
      );
  end if;
end $$;
-- 3D models (docs/design/design-v1-token-models.md 4.3). A model's sheet of 8
-- views is an asset of its own kind, an image with neither media nor facts,
-- which the media rule's last branch already holds. The kind check gains it
-- only while it lacks it, as the thumb, video and sound kinds' steps did, so
-- a boot does not re-check every row each time, and the new check accepts
-- every row the old one did.
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'assets'::regclass and conname = 'assets_kind_check' and pg_get_constraintdef(oid) like '%''model''%'
  ) then
    alter table assets drop constraint if exists assets_kind_check,
      add constraint assets_kind_check check (kind in ('map', 'token', 'handout', 'thumb', 'video', 'sound', 'model'));
  end if;
end $$;
-- The room's numbers (server/rooms/counted.ts). Each op row's `pub` is the
-- number its envelope took, which its log lines and turns carry and replay
-- reads in place of the row's seq. A member's op takes the server's clock in
-- milliseconds, or one past the room's last number when that is later, and
-- a row the server writes to keep its books takes the room's number as it
-- stands. Null on rows from before op version 57, which took their seq.
alter table room_ops add column if not exists pub bigint;
-- The room's stored number at its last commit, written in every commit that
-- holds ops or watermarks, so a load resumes from it and a restart keeps
-- every answer that commit held. A device's read never moves it. Null for a
-- room no build with these numbers has committed yet, which counts on from
-- its snapshot and stored rows.
alter table rooms add column if not exists pub bigint;
-- The ids of new things (server/rooms/createIds.ts): one row for every id an
-- applied op brought, a device's or the server's, written in the transaction
-- of the batch that applied it and rolled back with it. The room actor reads
-- a row until `until`, the last moment the server's clock could take its id
-- again, and a device asks after a reconnect whether the room holds its own
-- id until `ask_until`. A row is deleted once it is past both. Not room
-- state, never exported, and outside the storage quota.
create table if not exists room_ids (
  room_id text not null references rooms on delete cascade,
  id text not null,
  member_id text not null,
  accepted_at timestamptz not null,
  until timestamptz not null,
  ask_until timestamptz not null,
  primary key (room_id, id)
);
create index if not exists room_ids_member on room_ids (room_id, member_id, id);
create index if not exists room_ids_until on room_ids (room_id, until);
create index if not exists room_ids_ask_until on room_ids (ask_until);
-- Facts about this server, written once: `ids_since` is when it first loaded
-- a room on a build that keeps `room_ids`, which every room's id check reads.
create table if not exists server_facts (
  one boolean primary key default true check (one),
  ids_since timestamptz not null
);
-- When this server first ran a build that makes version 8 ids
-- (server/rooms/createIds.ts idsSince), set once by its own update after the
-- insert above, so a row an older build wrote takes it too. Null until then.
alter table server_facts add column if not exists sealed_since timestamptz;
-- A damage roll's receipt names the ask for saves that took it, written in
-- that ask's batch, so a roll goes with one ask for as long as its receipt
-- lives (server/rooms/receipts.ts).
alter table roll_receipts add column if not exists ask text;
-- Turn alerts (docs/design/design-v1-turn-alerts.md 4.2): one row for each
-- device and room that asked for a "Your turn" notification, holding its
-- browser's push subscription. The member is read from the grant at each
-- send, and the row goes with the grant, so a kick, a removal, a sign-out, a
-- session's expiry and a room's deletion all remove it. `vapid_key` is the
-- first 8 bytes of SHA-256 of the VAPID public key the server offered when
-- the row was written. `ok_at` marks a row a push service took under that
-- key, and every write that changes the endpoint or the key clears it with
-- the rest of the outcome columns. Not room state, never exported, and
-- outside the storage quota.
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
-- The order guard (server/push/store.ts, D-261129-431). Each room PUT and
-- DELETE carries an order, an epoch and a number its browser drew from a
-- counter in its own store, and the server applies only what is newer, so a
-- closed tab's PUT that lands after another tab's Forget never brings the
-- row back. `order_*` is the newest intent the row serves. `gen_*` is the
-- browser's record of the endpoint the row holds, so an older endpoint never
-- replaces a newer one. A row from before the guard holds epoch '', older
-- than any order a browser sends.
alter table turn_alert_subscriptions add column if not exists order_epoch text not null default '';
alter table turn_alert_subscriptions add column if not exists order_seq bigint not null default 0;
alter table turn_alert_subscriptions add column if not exists gen_epoch text not null default '';
alter table turn_alert_subscriptions add column if not exists gen_seq bigint not null default 0;
-- A DELETE's order, kept once its row is gone, so an older PUT that lands
-- later stores nothing. A session and room has a row or a tombstone, never
-- both. Kept apart from the rows, so no send, cap, row sweep, renewal or
-- endpoint move ever sees one. It goes with its grant as a row does, and
-- the hourly sweep takes one whose grant is no longer a current player's.
create table if not exists turn_alert_tombstones (
  session_id uuid not null,
  room_id text not null,
  order_epoch text not null,
  order_seq bigint not null,
  primary key (session_id, room_id),
  foreign key (session_id, room_id) references grants (session_id, room_id) on delete cascade
);
-- Each session's highest store epoch for the order guard (D-261129-432). A
-- browser that lost its store starts a new epoch, which begins with the time
-- it was made, so epochs compare as text in the order their stores began. A
-- new store's counter starting over never reads as older, and a request
-- still on the wire from a store the browser lost is refused rather than
-- taken as newer.
create table if not exists turn_alert_epochs (
  session_id uuid primary key references sessions on delete cascade,
  epoch text not null
);
