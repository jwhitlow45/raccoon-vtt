# Self-hosting

There are three ways to run RaccoonVTT, and the first is the simplest way
to run a server:

- [Self-hosting with the published image](#self-hosting-with-the-published-image)
  runs the image each release publishes.
- [Deploying](#deploying) builds the image on the server from a copy of the
  repository. The published image's steps refer back to it for the parts
  the two share.
- [The desktop app](#the-desktop-app) runs RaccoonVTT on one Windows, macOS
  or Linux computer, for players on the same network. It has its own backups
  and updates, below.

[Updating](#updating) and [Backups](#backups) cover the two server ways.
Running a server day to day, its admin commands, admin page and logs, is in
[operations.md](operations.md).

## Deploying

The production stack, `docker-compose.server.yml`, builds the image on the
server from a copy of the repository. It runs four containers, and none of
them publishes a port:

- `raccoon`, the app. Read-only root filesystem, no capabilities, runs as the
  `node` user (uid 1000). It can write only to `/data/assets` (the
  `raccoon-assets` volume) and an in-memory `/tmp`.
- `postgres`, reachable only from the app, on the `raccoon-db` volume.
- `backup`, which backs up the database and the images every night onto the
  `raccoon-backups` volume (see Backups below). It reaches postgres and
  nothing else.
- `egress`, a squid proxy and the app's only way to the internet. Port 3128
  allows only `serpapi.com`, `api.openverse.org`,
  `character-service.dndbeyond.com` and `challenges.cloudflare.com`. Port
  3129 allows any public host on port 443 (for "import an image from a URL").
  Both refuse every private, loopback and link-local address. The rules and
  their reasons are in [docker/squid.conf](../docker/squid.conf).
  `character-service.dndbeyond.com` is for importing a public D&D Beyond
  character into a stat block. To turn that off, remove it from the
  `strict_hosts` line of docker/squid.conf and restart the `egress`
  container: the link import then says D&D Beyond did not answer, and
  pasting the character's JSON still works.
  Port 3128 also allows the four push services that turn alerts send to,
  as the `push_hosts` line of docker/squid.conf. They are in
  [Turn alerts](#turn-alerts).

Your HTTPS front end (a reverse proxy or a tunnel) reaches the app over the
`raccoon-edge` network at `http://raccoon:3000`. The header of
`docker-compose.server.yml` has the full picture.

On the server, always pass `-f docker-compose.server.yml`. A bare
`docker compose up` starts the development stack instead.

### Before the first deploy

- A Linux server with Docker Engine 28 or later. The internal networks use
  `gateway_mode_ipv4: isolated`, which older engines reject with
  `unknown gateway mode isolated`. Check with
  `docker version --format '{{.Server.Version}}'`.
- The Docker Compose v2 plugin.
- A hostname for the site, for example `vtt.example.com`, and a way to serve
  it over HTTPS: a reverse proxy such as Caddy, nginx or Traefik, or a tunnel
  such as Cloudflare Tunnel. It must pass WebSockets through.
- Optionally, `iptables-persistent` (it provides `netfilter-persistent`), to
  keep the firewall rules of step 4 across reboots.

The internal networks have pinned subnets (192.168.206.0/24 to
192.168.208.0/24, and 172.31.243.0/28 for egress), so host firewall rules can
name them. If they clash with networks on your host, change them in
`docker-compose.server.yml`.

### 1. Get the code

```bash
git clone https://github.com/jwhitlow45/raccoon-vtt.git ~/raccoon-vtt
cd ~/raccoon-vtt
```

Every command from here on runs in that directory.

### 2. Write the .env file

Compose reads `.env` next to `docker-compose.server.yml`. It is gitignored.

```bash
cp docker/server.env.example .env
chmod 600 .env
sed -i "s/^POSTGRES_PASSWORD=$/POSTGRES_PASSWORD=$(openssl rand -hex 24)/" .env
sed -i "s|^ROOM_SECRET_KEY=$|ROOM_SECRET_KEY=$(openssl rand -base64 32)|" .env
```

`ROOM_SECRET_KEY` is the key the server keeps each room's player password
under, so a DM can show the player link and its QR code at any time. Keep
it: a new key makes every stored player password unreadable, and each DM then
changes the player password once to get a shareable link again. The keys
devices make the ids of new things under derive from it too: a new key gives
every member a new one, which an open page takes as it reconnects. The second
`sed` uses `|` because a base64 key can contain `/`.

Then open `.env` in an editor and fill in:

- `PUBLIC_ORIGIN`: `https://` plus the hostname, no trailing slash.
- `TZ` and `BACKUP_AT`: optional, the server's time zone (an IANA name such
  as `Europe/Berlin`) and the time of the nightly backup in it. Unset,
  backups run at 04:00 UTC.
- `SERPAPI_KEY`: optional, enables image search.
- `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET`: optional, both or neither.
  They turn on Cloudflare Turnstile, a free and usually invisible human
  check, on the create-room and import forms. They also turn on the join
  challenge: once a room sees 20 wrong passwords in an hour, joining it with
  the password needs the check too, instead of anyone being locked out.
  Without the keys there is no check anywhere.
- `ANIMATED_MAPS`: optional, `1` lets a DM use a WebM, MP4 or MOV video as
  an animated map. Unset or `0`, the server refuses video uploads, serves no
  video and every map shows its still. Read
  [If you use Cloudflare](#6-if-you-use-cloudflare) before you turn it on
  behind Cloudflare.
- `ROOM_SOUND`: optional, `1` lets a DM add music, background sounds and
  effects as MP3 files the room keeps and plays on every device. Unset or
  `0`, the server refuses sound uploads, serves no sound and refuses ops
  that name a sound file, and the Sound panel keeps only its built-in
  effects. Read [If you use Cloudflare](#6-if-you-use-cloudflare) before you
  turn it on behind Cloudflare.
- `TURN_ALERTS`: optional, `1` lets a player's phone show "Your turn" and the
  room's name as a notification when the turn comes and the app is not on
  screen. Unset or `0`, the server sends no pushes, offers no switch in the
  app and answers its routes with 404. Read [Turn alerts](#turn-alerts)
  before you turn it on, since it needs a few things of the server and sends
  one small message per turn through Google, Mozilla, Apple or Microsoft.
- `PREVIEW_POOL_MB`: optional, 128 unless set. It is the memory, in MiB,
  that every device's live drag, ruler and area previews may hold on the
  server at once. Each device takes a share of 848 KiB when it connects,
  enough for 400 KiB of previews waiting on the room and 448 KiB of the
  groups it drags, so 128 MiB holds 154 shares. Fifty of them are kept for
  the first DM device of each room, and the rest go to any device in the
  order they connect. A device that finds no share left still sends its
  camera, laser and pings, but its drags, rulers and areas show only on its
  own screen, and the log says `preview pool: a socket admitted off` with
  its role. When a device disconnects, its share goes to the device that
  has waited longest. The default comes from need: 13 rooms of six players
  and a DM take 91 shares, 75 MiB, and 128 MiB is 1.7 times that. Below
  106 MiB the pool no longer holds the 50 DM shares and 78 others that
  sizing counts on. Raise it only if the container's memory limit has room
  for it beside the loaded rooms and an image upload. The image decoder
  takes what the limit leaves beside everything else in the container,
  less 200 MiB, and the largest maps need about 850 MiB of that, so a
  larger pool leaves less for them.

To get the Turnstile keys, open the Cloudflare dashboard, then Turnstile,
then Add widget:

- Widget name: anything, for example `raccoon-vtt`.
- Hostname: the host from `PUBLIC_ORIGIN`.
- Widget mode: Managed.

Create it, then copy its site key into `TURNSTILE_SITE_KEY` and its secret
key into `TURNSTILE_SECRET`. The widget's hostname must be the host in
`PUBLIC_ORIGIN`: in production a token solved anywhere else is refused, so
room creation would fail with a mismatch.

Paste keys in the editor rather than on a command line, so they stay out of
the shell history. Compose refuses to start while `POSTGRES_PASSWORD`,
`PUBLIC_ORIGIN` or `ROOM_SECRET_KEY` is empty.

### 3. Build and start

```bash
docker compose -f docker-compose.server.yml up -d --build
docker compose -f docker-compose.server.yml ps
```

`raccoon`, `postgres` and `egress` should show `(healthy)` within about 30
seconds, and `backup` should show `Up` (it has no health check: it sleeps
until the nightly backup). The image
builds on the server itself, so it gets the server's CPU architecture and the
matching native binaries for sharp and argon2.

If `raccoon` keeps restarting, its log says why:

```bash
docker compose -f docker-compose.server.yml logs raccoon
```

A missing or wrong variable shows up as `Refusing to start in production
without ...` or `Invalid environment`.

### 4. Firewall rules (recommended, once)

The `egress` container is the only one with a real gateway, so it could
address the host itself. squid refuses private addresses already, and these
two rules back that up in case squid is compromised or a DNS answer changes
between squid's check and its connect.

```bash
sudo iptables -I INPUT 1 -i br-rvtt-egress -j DROP
sudo iptables -I DOCKER-USER -i br-rvtt-egress -d 10.0.0.0/8,172.16.0.0/12,192.168.0.0/16,100.64.0.0/10,169.254.0.0/16 -j DROP
sudo netfilter-persistent save
```

Run them once. Running them again adds duplicate rules. To see what is there:

```bash
sudo iptables -S INPUT | grep br-rvtt-egress
sudo iptables -S DOCKER-USER | grep br-rvtt-egress
```

The bridge keeps the name `br-rvtt-egress` when the network is recreated, so
the rules stay valid across deploys.

### 5. Put HTTPS in front of it

The app speaks plain HTTP on port 3000 inside the `raccoon-edge` network and
expects HTTPS outside: it refuses to start in production unless
`PUBLIC_ORIGIN` is an `https://` origin, and its WebSocket checks the Origin
header against it exactly. Whatever serves the site must:

- Terminate TLS for the hostname in `PUBLIC_ORIGIN`.
- Forward every path, `/ws` included, to `http://raccoon:3000`, with
  WebSocket upgrades passed through.
- Keep the `Origin` header as the browser sent it. Most proxies do by
  default.
- Allow a response at least 30 seconds to arrive. A newcomer waiting for a
  DM to let them in holds a request open for up to 25 seconds. Cloudflare
  allows 125 seconds, and nginx 60 by default.

The image's Node and the `https` profile's Caddy both offer the post-quantum
hybrid key exchange X25519MLKEM768 by default, and the image build fails if
its Node cannot. A proxy or tunnel you supply must offer it itself.

Run the proxy or tunnel as a container that joins `raccoon-edge`. A proxy
installed on the host itself cannot reach the app: it publishes no port,
and its networks have no address on the host. `raccoon-edge` is created by
step 3. In the proxy's own compose file, add it as an external network.
Keep the network that gives the proxy its internet access, usually `default`:
`raccoon-edge` is internal, and a service's `networks:` list replaces the
implicit default network, so listing `raccoon-edge` alone would cut the proxy
off (no tunnel, no certificates):

```yaml
services:
  proxy:                # your reverse proxy or tunnel service
    networks:
      - default         # its way to the internet, kept
      - raccoon-edge

networks:
  default: {}
  raccoon-edge:
    external: true
```

Then recreate the proxy (`docker compose up -d` in its project) and check
that both containers are on the network:

```bash
docker network inspect raccoon-edge --format '{{range .Containers}}{{.Name}} {{end}}'
```

**Client addresses and rate limits.** Every per-address limit keys on the
address the app takes from the `CF-Connecting-IP` header, because
`docker-compose.server.yml` sets `TRUST_CF_CONNECTING_IP=1`. That covers
joins, wrong room passwords, room creation, admin sign-in, image search,
uploads, open sockets, and the request limit for visitors who are not
signed in to a room. Cloudflare always overwrites that header, so behind
Cloudflare it is exact, as long as the server can be reached only through
Cloudflare (a tunnel, or a firewall that admits only Cloudflare). Behind
any other front end you must make the proxy overwrite it with the real
client address too. If the proxy passes it through, anyone can send a
made-up `CF-Connecting-IP` with each request and get around every limit,
including the limit on guessing a room's password. If your front end
cannot set the header, change that line in `docker-compose.server.yml` to
`TRUST_CF_CONNECTING_IP=0`. The limits then see every visitor as the
proxy's one address, which is safe but strict. That edit is a local change
to a tracked file. If an update changes the same file, `git pull` stops,
and `git stash`, `git pull`, then `git stash pop` carry the edit across.

For example, with Caddy, which gets a certificate on its own:

```
vtt.example.com {
    reverse_proxy raccoon:3000 {
        header_up CF-Connecting-IP {remote_host}
    }
}
```

With nginx, inside the `location` that proxies to `http://raccoon:3000`, set
`proxy_set_header CF-Connecting-IP $remote_addr;` along with the usual
`Upgrade` and `Connection` headers for WebSockets.

With Cloudflare Tunnel, add a public hostname (newer dashboards call it a
published application route) for the host with service type `HTTP` and URL
`raccoon:3000`, or this ingress rule above the catch-all in a local
`config.yml`:

```yaml
- hostname: vtt.example.com
  service: http://raccoon:3000
```

Until the front end is in place, nothing outside the server can reach the
app.

### 6. If you use Cloudflare

These zone settings keep Cloudflare from breaking the app:

- Network: WebSockets on.
- SSL/TLS, Edge Certificates: Always Use HTTPS on.
- Speed: Rocket Loader off.
- Scrape Shield: Email Obfuscation off.
- Security, Bots: Bot Fight Mode off.
- Caching, Configuration: Browser Cache TTL set to "Respect Existing Headers".
- Security, WAF: no challenge or managed-challenge rule that matches `/api/*`
  or `/ws`. A challenge breaks the WebSocket and every API call.

Animated maps serve each map's video, up to 64 MB, through the same
hostname. Cloudflare's
[Service-Specific Terms](https://www.cloudflare.com/service-specific-terms-application-services/)
say that a plan below Enterprise may serve video and other large files
through its CDN only with Cloudflare's paid services for them, and that
Cloudflare may limit a site that does otherwise. The limit would fall on
the whole site, not only on the videos, so `ANIMATED_MAPS` is off unless
you set it to `1`. Turn it on behind Cloudflare only if you accept that,
or if you serve the site another way.

Room sound serves each sound as an MP3 of up to 24 MB, streamed in pieces
as it plays, through the same hostname, and music uses about 60 MB an hour
on each device that plays it. The same terms may count that as large files,
so `ROOM_SOUND` is off unless you set it to `1`, for the same reason.

### 7. Check it and make your group's room

`https://<your host>/healthz` should answer `{"status":"ok"}`.

Anyone with the site's address can create a room, within daily limits. You
can also create your group's room from the server, so the limits never get
in the way, and pin it so it is never unloaded to make space:

```bash
docker compose -f docker-compose.server.yml exec raccoon node scripts/admin.ts create-room "Game Night" "Dana"
docker compose -f docker-compose.server.yml exec raccoon node scripts/admin.ts pin ABCD-EFGH
```

`create-room` takes the room's name and the DM's name, and prints the room
ID, a generated player password, the player link and the DM link. Open the
DM link on the DM's device, then add more DM devices from inside the app.
Send the player link to the players: it carries the password, so opening it
joins without typing anything. Replace `ABCD-EFGH` with the printed room ID.

### Turn alerts

`TURN_ALERTS=1` makes the server send each player's phone a notification
titled "Your turn", with the room's name as its text, when the turn passes to
a creature that player answers for. It reaches a locked phone, which the
app's own pill, vibration and chime cannot. A player turns it on for their
own device in the menu, under This device, and the switch shows only while
the server has it on. The DM gets no alerts. A page of the player that is on
screen in time, even on another device, stops the alert, which otherwise
goes out 5 seconds after the turn comes.

The server refuses to start with `TURN_ALERTS=1` unless:

- `ROOM_SECRET_KEY` is set to a real key. The development key is refused.
- `PUBLIC_ORIGIN` is `https://` on a real host, not `localhost`, `127.0.0.1`
  or `::1`. Apple's push service refuses a sender that names such an origin.

**What it sends and to whom.** Each message is encrypted for one device and
holds only the room's ID and name, padded to a fixed size. The notification's
words come from the app, so no creature, round or map ever leaves the
server. The push services still learn the server's address, the site's origin,
each device's endpoint, the size of the message and when it was sent, which
is roughly when a player's turns come. Google, Mozilla, Apple and Microsoft
run them, according to the player's browser. The server logs the room ID, the
push service's host and the answer, never an endpoint, a key or a message.

**What an egress proxy must allow.** Every push goes out through the strict
proxy port, so a proxy you run yourself in place of the shipped squid must
allow these on port 443, and the shipped one already does as `push_hosts` in
docker/squid.conf:

- `fcm.googleapis.com`, for Chrome, Edge, Samsung Internet and every
  Android browser that uses Google's service.
- `updates.push.services.mozilla.com`, for Firefox.
- `web.push.apple.com`, for Safari and the iPhone's Home Screen app.
- `*.notify.windows.com`, any host under that name, since Windows gives each
  subscription its own. It is the only entry in squid.conf with a leading dot.

The server also checks each device's endpoint against this list when the
device turns alerts on and again at each send, and it follows no redirect.
Take a name out of `push_hosts` to refuse that service: its devices then get
no alerts and the log shows the failed sends.

**The key.** The server derives its push signing key, and the key that
names each message's topic, from `ROOM_SECRET_KEY`, so there is nothing more
to keep. It means that key now does one more job, and that changing it has a
cost:

- A new `ROOM_SECRET_KEY` stops the server signing as it did, but the push
  services keep accepting the old key for every subscription made under it,
  until that browser unsubscribes. Deleting rows on the server revokes
  nothing there.
- Each player's device renews on its own: the next time the player opens the
  room with alerts on, the page unsubscribes the old subscription and makes
  a new one under the new key. A device that is never opened again keeps its
  old subscription. Until then the server sends it nothing, since it skips a
  row made under another key.
- So after you change the key, tell each player to open the room once.
- A leaked `ROOM_SECRET_KEY` together with a dump of the database's
  `turn_alert_subscriptions` table lets someone send those devices a
  notification titled "Your turn" with up to 80 characters of their choosing
  as its text. Tapping it opens only a room page of your site. It is a
  spoofed or spammed line on a lock screen and nothing more, and the key
  opens more than this, as [Write the .env file](#2-write-the-env-file)
  says. The remedy is the one above: change the key, then each player opens
  the room once.

**Updating.** The update that adds turn alerts changes docker/squid.conf, so
run `restart egress` after it, as [Updating](#updating) does. Without it, squid keeps its
old list and every push is refused. On the published image, `up -d` restarts
`egress` on its own when the new `compose.yml` changes its rules.

**Going back.** An older build has no `/sw.js`, so it answers that address
with the app's page, the browser's check for a newer worker fails, and the
worker it installed earlier stays on each phone. It is harmless: it handles
only pushes and notification taps and never touches a request, and the older
server sends no pushes. The `turn_alert_subscriptions` table stays too, and
an older build ignores it. Running the new build again picks it up.

**The desktop app** has no turn alerts. Players reach it over plain HTTP on
the network, where a browser offers no service worker or push, so the app
refuses `TURN_ALERTS=1` and never shows the switch.

## Self-hosting with the published image

Each release is also an image on Docker Hub,
`docker.io/jwhitlow45/raccoon-vtt`, for linux/amd64 and linux/arm64, so a
server needs only two files from the release, `compose.yml` and `.env`.
`selfhost/compose.yml` is the stack of
[Deploying](#deploying) with the published image in place of the build, so
what that section says about the containers, the networks and the egress
proxy holds here too. It adds two things:

- `config-files`, which copies the egress proxy's rules, the backup script
  and Caddy's settings onto a volume, then exits. All three are written
  into `compose.yml` itself.
- An optional `https` profile that runs Caddy as the HTTPS front end.

Its project, network and volume names are the same as
`docker-compose.server.yml`'s, so the two cannot run on one host at once.

### Verify the image

Images published with signing enabled carry a keyless Cosign signature for
their multi-architecture digest. With [Cosign v3 or later](https://docs.sigstore.dev/cosign/verifying/verify/)
installed, replace `X.Y.Z` in both places with the release version and verify its release
workflow identity before running it. Older releases may be unsigned.

```sh
cosign verify \
  --certificate-identity 'https://github.com/jwhitlow45/raccoon-vtt/.github/workflows/image.yml@refs/tags/vX.Y.Z' \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com \
  docker.io/jwhitlow45/raccoon-vtt:X.Y.Z
```

### What you need

- A Linux server with Docker Engine 28 or later, as in
  [Before the first deploy](#before-the-first-deploy).
- The Docker Compose plugin, 2.31 or later, the oldest tested. Older ones
  cannot read the file's inline configs, its volume `subpath` mounts or
  `restart` in `depends_on`. Check with `docker compose version`.
- A hostname for the site, for example `vtt.example.com`.
- One way to serve it over HTTPS:
  - The `https` profile. The hostname's DNS record points at the server,
    and ports 80 and 443 are open to the internet. Caddy gets and renews
    the certificate on its own.
  - Or your own reverse proxy or tunnel, set up as in
    [Put HTTPS in front of it](#5-put-https-in-front-of-it). Behind
    Cloudflare, use this, a tunnel or your own proxy, rather than the
    `https` profile: Caddy would see every visitor as a Cloudflare address.

The networks use the subnets listed in Before the first deploy, and Caddy's
adds 172.31.243.16/28. If any of them clash with a network on your host,
do not edit `compose.yml`, which every update replaces. Put new subnets in
a file named `compose.override.yml` next to it, which Compose reads on its
own, for example:

```yaml
networks:
  raccoon-edge:
    ipam:
      config: !override
        - subnet: 10.89.6.0/24
  raccoon-data:
    ipam:
      config: !override
        - subnet: 10.89.7.0/24
  raccoon-proxy:
    ipam:
      config: !override
        - subnet: 10.89.8.0/24
  raccoon-egress:
    ipam:
      config: !override
        - subnet: 10.89.9.0/28
  raccoon-https:
    ipam:
      config: !override
        - subnet: 10.89.9.16/28
```

List only the networks you move. `!override` replaces the subnet instead
of adding a second one. The firewall rules name the bridges, not their
subnets, so they need no change.

### 1. Download the files

Pick a release from the repository's
[tags](https://github.com/jwhitlow45/raccoon-vtt/tags), `vX.Y.Z`, and download
its two files into a folder of their own:

```bash
mkdir ~/raccoon-vtt && cd ~/raccoon-vtt
tag=vX.Y.Z
curl -fsSLo compose.yml "https://github.com/jwhitlow45/raccoon-vtt/raw/$tag/selfhost/compose.yml"
curl -fsSLo .env "https://github.com/jwhitlow45/raccoon-vtt/raw/$tag/selfhost/env.example"
chmod 600 .env
```

v0.7.0 has no image: take v0.7.1 or later. Every command from here on runs in
that folder. `compose.yml` is the only compose file in it, so no command needs
`-f`.

### 2. Write the .env file

```bash
sed -i "s/^POSTGRES_PASSWORD=$/POSTGRES_PASSWORD=$(openssl rand -hex 24)/" .env
sed -i "s|^ROOM_SECRET_KEY=$|ROOM_SECRET_KEY=$(openssl rand -base64 32)|" .env
```

Then open `.env` in an editor. Set `PUBLIC_ORIGIN` and the optional
settings as in [Write the .env file](#2-write-the-env-file), which also says
why to keep `ROOM_SECRET_KEY`. Three more lines are new here, and the file
explains each:

- `COMPOSE_PROFILES=https`: uncomment it to run Caddy. Every
  `docker compose` command then includes it, `pull` and `down` too.
- `RACCOON_VERSION`: the release to run. Unset, it is the minor release the
  file came with, such as `0.1`, so updates bring its newest patch.
- `TRUST_CF_CONNECTING_IP`: 0 unless you set it, unlike the server stack.
  Set it to 1 only when every request reaches the app through something that
  overwrites the `CF-Connecting-IP` header with the visitor's address:
  Cloudflare, or the `https` profile's Caddy. Anywhere else, 1 would let
  anyone pick their address and get around every per-address limit. At 0
  those limits see the front end's one address, which is safe but strict
  (Client addresses and rate limits, in
  [Put HTTPS in front of it](#5-put-https-in-front-of-it)).

### 3. Start it

```bash
docker compose up -d
docker compose ps
```

`raccoon`, `postgres`, `egress` and, with the profile, `caddy` should show
`(healthy)` within about 30 seconds. `backup` shows `Up`, and
`config-files` shows `Exited (0)` once it has copied its files. A missing
variable stops compose before anything starts, and
`docker compose logs raccoon` says why the app will not start.

Without the `https` profile, put your own front end on `raccoon-edge`, as
in [Put HTTPS in front of it](#5-put-https-in-front-of-it). Either way, add
the [firewall rules](#4-firewall-rules-recommended-once) once, and if the
site is behind Cloudflare, check [its settings](#6-if-you-use-cloudflare).

With the `https` profile, Caddy's bridge, `br-rvtt-https`, has a real
gateway too, so a compromised Caddy could reach the host and your network.
Two more rules, once, keep it to the internet. They match only connections
Caddy starts, so the answers to visitors on ports 80 and 443 still pass:

```bash
sudo iptables -I INPUT 1 -i br-rvtt-https -m conntrack --ctstate NEW -j DROP
sudo iptables -I DOCKER-USER -i br-rvtt-https -d 10.0.0.0/8,172.16.0.0/12,192.168.0.0/16,100.64.0.0/10,169.254.0.0/16 -m conntrack --ctstate NEW -j DROP
sudo netfilter-persistent save
```

Caddy resolves names through Cloudflare's 1.1.1.1, as the egress proxy
does, so these rules never cut off its DNS.

### 4. Make your group's room

`https://<your host>/healthz` should answer `{"status":"ok"}`. Then, as in
[Check it and make your group's room](#7-check-it-and-make-your-groups-room):

```bash
docker compose exec raccoon node scripts/admin.ts create-room "Game Night" "Dana"
docker compose exec raccoon node scripts/admin.ts pin ABCD-EFGH
```

The [Admin commands](operations.md#admin-commands) and the [Admin page](operations.md#admin-page) work
the same way here. Write each of their commands without
`-f docker-compose.server.yml`.

### Update to a new release

Everyone finishes and saves what they are writing first, since a page reloads
after the update. Then back up, pull the release and recreate what changed:

```bash
cd ~/raccoon-vtt &&
docker compose exec backup sh /backup/backup.sh once &&
docker compose pull &&
docker compose up -d
```

These are one command, so a backup that fails stops it before anything
changes. [Run one now](#run-one-now) shows the line a good backup prints.

`pull` brings the newest image of the release in `RACCOON_VERSION`, which
step 2 describes. Set an exact release such as `RACCOON_VERSION=0.1.2` to
change versions only when you edit that line.

A new minor or major release can come with a new `compose.yml`. Download that
one file at the release's tag. Step 1's block also downloads an example
`.env`, which would replace yours and the secrets in it:

```bash
cd ~/raccoon-vtt &&
tag=vX.Y.Z &&
curl -fsSLo compose.yml "https://github.com/jwhitlow45/raccoon-vtt/raw/$tag/selfhost/compose.yml"
```

A `RACCOON_VERSION` set in your `.env` wins over the new file, so set it to the
new release or remove the line. Then run the update command at the start of
this section, which backs up, pulls and recreates. When the new file changes
the proxy's rules or the backup script, `up -d` restarts `egress` and `backup`
with them on its own. Read the [update notes](#update-notes) for the release
you move to, since some updates change how rooms are saved and older releases
cannot read them.
[Going back to an older build](#going-back-to-an-older-build) says what
returning to one takes.

### Back up and restore

[Backups](#backups) applies as it is, with the same volumes. Run its
commands in this folder and without `-f docker-compose.server.yml`, for
example:

```bash
docker compose exec backup sh /backup/backup.sh once
docker compose exec backup ls /backups
docker compose --profile restore run --rm restore sh /backup/backup.sh restore raccoon-2026-10-14-090000-abcd1234
```

On a new server, follow steps 1 to 3 above with the same `ROOM_SECRET_KEY`,
then [Restore](#restore) from putting the copied backups onto the volume.

### Remove it

Removing raccoon-vtt deletes every room, every image and every backup on
the server, so first copy off anything you want to keep, as
[Copy the backups off the server](#copy-the-backups-off-the-server) shows.
Then stop the stack, delete its containers, networks, volumes and images,
and delete its folder:

```bash
cd ~/raccoon-vtt
docker compose down --volumes --rmi all
cd ~ && rm -r ~/raccoon-vtt
```

A server that builds its own image, as in [Deploying](#deploying), is
removed the same way, with `-f docker-compose.server.yml` added to the
`down` command. If you added the firewall rules, remove each one by
running its `iptables -I` line again with `-D` in place of `-I` and
without the rule number `1`, then save them with
`sudo netfilter-persistent save`.

## Updating

Everyone finishes and saves what they are writing first, since a page reloads
after the update. Then back up and update:

```bash
cd ~/raccoon-vtt &&
docker compose -f docker-compose.server.yml exec backup sh /backup/backup.sh once &&
git pull &&
docker compose -f docker-compose.server.yml up -d --build &&
docker compose -f docker-compose.server.yml restart egress
```

These are one command, so a backup that fails stops it before anything changes.
[Run one now](#run-one-now) shows the line a good backup prints. The last line
is there because squid reads docker/squid.conf only when it starts, and Compose
does not count a change to that file as a change to the `egress` container, so
without it an update that allows a new host leaves the old list in force. Image
search and imports fail for the second or two squid takes to start again.

Compose rebuilds the image and replaces only the containers that changed. On
the way down the app closes every WebSocket with code 1012, finishes each
room's current write and saves a snapshot, so phones reconnect on their own
within a few seconds and lose nothing. The stop itself takes a few seconds:
a phone that has not answered the close within 2 seconds is cut off, and
once every WebSocket has closed, often at once, so is any request still on
its way, an upload included. Its log lines run from `shutting down` to
`shut down`, each step with the milliseconds since the stop began. A stop
that could not save a room, or lost anything else on the way, still runs
every step, then logs `shutdown failed` with each step's loss and the rooms
it did not save, and exits with code 1. The restart clears every DM's and
player's undo history, which is never stored, so nothing that was undoable
before an update can be undone after it.

A page left open across an update, a table display included, reloads itself
when the update raises the change format (op version) or changes the page's
code. It waits until its changes are saved, and while a form holds something
typed and not sent or an upload runs, it says so and waits for that too. A page
opened on v0.6.7 or an earlier release waits only for changes already sent, so
its reload loses whatever a form still holds. An update that changes only the
server's code reloads no page. A table display in full screen leaves full
screen at that reload. A page opened on v0.6.7 or an earlier release knows of
the change format at most, so until it is reloaded by hand after an update that
keeps that format, it works by the old rules.

Images are pinned by digest: the Node base in `Dockerfile`, and postgres and
squid in `docker-compose.server.yml`. They do not update on their own. To
take base image fixes, look up the new digest, change the pin and redeploy:

```bash
docker buildx imagetools inspect node:24-trixie-slim
docker buildx imagetools inspect postgres:17-alpine
docker buildx imagetools inspect ubuntu/squid:latest
```

Keep postgres on major version 17. Moving to 18 needs a dump and restore,
not just a new tag.

### Going back to an older build

Updates step two formats: the room format, `schema_version` in
`room_snapshots`, and the change format, `op_version` in `room_ops`. Rooms,
backups and stored changes from before an update take its formats as they
load, with no conversion by hand. A build cannot read a format newer than
its own, whatever the room holds, and its log gives the format by number in
a line such as "cannot migrate from version 34 down to 31". What going back
takes depends on which of the two changed, as the
[update notes](#update-notes) say.

**The room format.** A build from before the step answers "Something went
wrong" for every room the newer build has saved, so going back needs the
backup taken just before the update. Check out the commit you ran before
(`git log` lists it), rebuild with
`docker compose -f docker-compose.server.yml up -d --build`, then follow
[Restore](#restore) with that backup. Every room loses what changed after
it. Each such update is its own boundary: to go back past two, restore the
backup taken before the earlier one.

**The change format only.** Snapshots keep their version, so a room whose
saved snapshot holds all its changes still opens in an older build. Stop the
server cleanly first, with
`docker compose -f docker-compose.server.yml stop raccoon` or an ordinary
update, because that saves a snapshot of every room. Then rebuild the commit
you ran before, and every room loads. A clean stop's last log line is
`shut down`. A server that crashed or was killed can leave changes an older
build cannot replay, and it then serves those rooms read-only, as they stood
before the first of them. So can a stop whose last line is `shutdown failed`
or, after 25 seconds,
`shutdown did not finish in time: forced exit`, both with exit code 1.
Restore the backup taken just before the update instead, and every room
loses what changed after it.

**The published image.** The release you ran before takes the place of the
commit. Set `RACCOON_VERSION` in `.env` to it, download its `compose.yml` as
in [step 1](#1-download-the-files) when its minor release differs from
yours, then run `docker compose pull` and `docker compose up -d` in place of
the rebuild. Every other command runs without
`-f docker-compose.server.yml`, as `docker compose stop raccoon` does for
the clean stop.

**Open pages.** A server set back to a release after v0.6.7 reloads the pages
left open on the newer build by itself, as an update does. v0.6.7 and earlier
releases do not say which page they serve, so a page left open, a table
display included, keeps the newer build's code until someone reloads it by
hand.

### Update notes

Each release's formats, from `shared/migrate.ts` at its tag:

| Release | Room format | Change format |
| --- | --- | --- |
| v0.7.1 | 55 | 79 |
| v0.7.0 | 55 | 79 |
| v0.6.7 | 53 | 71 |
| v0.6.6 | 53 | 71 |
| v0.6.5 | 53 | 71 |
| v0.6.4 | 53 | 71 |
| v0.6.3 | 53 | 71 |
| v0.6.2 | 53 | 71 |
| v0.6.1 | 53 | 71 |
| v0.6.0 | 53 | 70 |
| v0.5.0 | 49 | 65 |
| v0.4.0 | 49 | 65 |
| v0.3.1 | 31 | 40 |
| v0.3.0 | 31 | 40 |
| v0.2.0 | 26 | 25 |
| v0.1.0 | 23 | 22 |

Compare the rows of the release you run and the one you go back to, since
not every format step has a note below. A build between releases has its
formats at the top of `shared/migrate.ts`, as `SNAPSHOT_VERSION` and
`OP_VERSION`. Each note sits under the first release that has its update,
newest first.

**Since v0.7.1**

- **Two people at once** ([design](design/design-v1-two-at-once.md)): change
  format 80, room format unchanged. Two DMs who change different things about
  one map phase, light, pin, stamp, label or scene light now both keep their
  change. Initiative typed for several leaves alone a creature whose number
  another DM set meanwhile, and says so. Moving the players starts the scene's
  sound in the same step. A page opened later asks the Concentration saves that
  still wait, for damage since the update. Back up the database just before the
  update, and reload DM pages first, since a page from before still sends its
  lists, lights and pins whole. An older build makes no use of the new marks. On
  a server set back to one, a page left open from this version is refused most
  changes to scenes and maps, Save values and moves of the players until it
  reloads. An older build also refuses to import an export whose Log holds a
  Concentration save since the update.

**v0.7.1**

- **Security fix: the WebSocket library**: no format step. **Every
  self-hoster should update to this release.** Somebody in a room, or with a
  link that lets them in, could stall or crash the server for every group on
  it. On a server, anyone who reaches the site can make a room of their own. In
  the desktop app only the host's computer can. v0.7.0 and every release before
  it have this flaw. ws 8.23.4 closes the four advisories behind it, all rated
  high:
  [GHSA-rx28-c24h-x234](https://github.com/advisories/GHSA-rx28-c24h-x234),
  [GHSA-w7p6-25gg-jppr](https://github.com/advisories/GHSA-w7p6-25gg-jppr),
  [GHSA-25qv-j4h4-x525](https://github.com/advisories/GHSA-25qv-j4h4-x525) and
  [GHSA-8862-65x6-997w](https://github.com/advisories/GHSA-8862-65x6-997w).
  None of them opens a room or its data to anybody. Nothing needs setting.
- **Coming from v0.6.7**: v0.7.0 was tagged and never published, so it has no
  image, no GitHub Release and no desktop installers, and this is the first
  release to bring what it holds. Everything under v0.7.0 below applies to this
  update too, above all the backup just before it.
- **Going back**: to v0.7.0, on a server that builds its own image, every room
  opens without a backup, since both formats are the same. To v0.6.7, it takes
  the backup from just before the update, as [Going back to an older
  build](#going-back-to-an-older-build) says for the room format. Either one
  brings the flaw back.

**v0.7.0**

Tagged only: v0.7.1 was published in its place.

- **Coming from v0.6.7**: room format 53 to 55 and change format 71 to 79, in
  the steps below, with no new setting and no new table. Before the update,
  everyone finishes and saves what they are writing. Pages left open on v0.6.7,
  table displays included, reload themselves a few seconds after it. They wait
  for changes already sent to be saved, and not for a form half filled in, a
  message not sent or an upload under way, which the reload loses. Back up the
  database just before the update. v0.6.7 answers "Something went wrong" for
  every room this release has saved, so going back takes that backup, as [Going
  back to an older build](#going-back-to-an-older-build) says for the room
  format. It also refuses to import a file exported from this release. With the
  published image, download the `compose.yml` of v0.7.1, and if your `.env`
  sets `RACCOON_VERSION`, set it to `0.7.1` or remove the line, both before the
  update's command, as [Update to a new release](#update-to-a-new-release)
  says. Read the steps below for what changes at the table. Their separate
  format numbers matter only to a server that ran a build from between the two
  releases.
- **A new look and layout**: no format step. Every DM and player has it from
  the first page they load after the update, so tell your groups before their
  next session. The Log panel is now called **Chat**, and the **Docs** page has
  two short guides, the [DM quick start](dm-quick-start.md) and the [player
  guide](player-guide.md), that say where things are.
- **One roll lands once, and a press that came too late is refused**
  ([design](design/design-v1-one-roll-once.md)): change format 79. An HP line
  keeps which roll it came from. A DM's device, and a player's that shows both
  the roll and who dealt the hit, asks before it applies the same damage or
  healing again. Moving the players, ending a fight, stopping the clock,
  deleting a scene, revealing a fog draft and saving the calendar are refused
  when somebody else changed the same thing first. Lowering a maximum to 0 no
  longer knocks a creature out, and a combatant hidden by hand after its first
  turn stays hidden. Until a page reloads, its presses land as they did. Damage
  dealt before the update shows no check on its roll, so that roll's chips
  stand there as if nothing was applied. An older build makes no use of the new
  marks. On a server set back to one, a page left open from this version is
  refused damage from a roll, and the damage roll of a critical hit, until it
  reloads. An older build also refuses to import an export whose Log holds
  damage or healing applied from a roll since the update, or a damage roll that
  used up a critical hit.
- **A concentration save is settled once**: change format 78. Passed, Failed or
  Legendary Resistance settles a save on every page that shows it, and the room
  refuses a later answer. The save is asked of whoever has the creature now. On
  a page from before the update, Passed closes the save on that page alone, and
  a save passed elsewhere stays open. An older build asks again for a save
  passed since the update while its concentration lasts, and refuses to import
  an export whose Log holds one.
- **Undo marks what it took back**: change format 77. An Undo or a Redo marks
  the damage it took back or brought back in the Log, so undoing damage takes
  its concentration save off the screen, Redo asks again, and the room refuses
  a save's Failed or Legendary Resistance that arrives after the Undo. An Undo
  from before the update marks none, and the save it left open stays until
  someone answers it. A page from before the update keeps asking for a save
  whose damage was undone, and its Failed still ends the concentration. An
  older build makes no use of the marks and sends them to no player. It counts
  their size, so a player's oldest lines can move behind **Show older** a
  little sooner. It refuses to import an export whose Log holds undone damage
  or a concentration save asked since the update.
- **Two people changing one text**: change format 76. A page now says which
  text or list a save was made from, and the room refuses a save made from an
  older one, so no save replaces somebody else's words. Journal pages, notes,
  classes, class resources, stat blocks, saved encounters and playlists use it.
  A page from before the update says nothing of the kind, and its saves still
  replace what is there.
- **Edited messages**: change format 75. A person can correct a message they
  sent for 15 minutes. The room keeps the message as it was and adds the new
  words as a line of their own, for the people who got the message, and a file
  exported from Chat has both. A page from before the update and an older build
  both show an edit as a new message, to the same people. An older build
  refuses to import an export that holds an edit.
- **Characters the DM keeps out of the party**: change format 74, room
  format 55. Each room settles its characters once as it loads after the
  update and stores the result with its first change. These characters now read
  to players as any creature on the map, which changes what a room you already
  have shows them:
  - A character with no player that isn't marked **In the party** leaves the
    players' lists, and so does one whose player left the room before the
    update. Turn on **In the party** on its page to bring it back. The update
    turned it on for a character whose tokens players own under its own name,
    so turn it off for any NPC you only lent.
  - An NPC the table should know by name needs nothing while its token shows
    the name. To keep one in the party's list all the time, turn on **In the
    party**, which also shares its sight.
  - Lines about the DM's own characters leave the players' Chat, and new ones
    show there only while the player sees the creature. The DM's Chat calls
    them by their token's name from now on.
  - **Players see HP as** now counts on those characters' tokens, and on a
    party member's token that hides its name. One that was set to numbers or
    a bar starts at "Healthy, Bloodied, Dying, Dead". Choose **Exact
    numbers** or **A bar** again where you want it.
  - The DM's own characters die at 0 HP while **Monsters die at 0 HP** is on.
- **A character in the party before a player plays it**
  ([design](design/design-v1-prepared-party.md)): change format 73, room
  format 54. A character stores whether the DM put it in the party, and the
  ones in rooms you already have start out of it, but for those the step above
  puts in. A character no player plays rests with Long Rest for the party only
  while **In the party** is on. Until it reloads, an old DM page has no In the
  party switch, and still marks such a character's Initiative row "Secret until
  its turn" though players see it.
- **Where an HP change came from**: change format 72. A new HP line in the Log
  records who applied the change and, when it applied a roll or a group save's
  damage, the creatures behind it, as far as each reader may know them. New
  lines about the room's clock read the day apart from a month whose name ends
  in a digit, such as "Day 1 of Month 1". Lines from before the update keep
  their words. The room now keeps more of its size limit for what the players
  add, since each HP line counts who may read what. That is 2.75 MiB for a room
  of six members with "Who can move any token" set to "No one" and "Players can
  apply damage and healing" off (was 2.25 MiB), 3 MiB with either on (was
  2.75 MiB), and up to 5.5 MiB with 50 members (was 3.5 MiB). So the DM's new
  things stop sooner, at 7.75 MiB of the room's 11 MiB for such a room (was
  8.25 MiB) and at 5 MiB with 50 members (was 7 MiB). In a room already past
  that, they read "Not saved. The room is full: it keeps the rest for what the
  players add.", while the players' adds and all play go on. An older build
  shows these HP lines in their old words, and refuses to import an export that
  holds one.

**v0.6.7**

**v0.6.6**

- **Room import memory**: no setting or format change, and the memory limit
  in the compose files is as before. The line a room import draws between an
  image too big for the server at rest and one that needs a quieter server
  now counts the import's own process and what other users take under a
  shared memory limit, so a backup no longer stops at the same image on
  every run when the image fits. A server that has run a long time can still
  stop at an image on every run. Then restart the server when no one is
  playing and run the import again soon after, as
  [Admin commands](operations.md#admin-commands) show.

**v0.6.5**

- **Map memory**: no setting or format change, and the memory limit in the
  compose files is as before. The image decoder now holds its own memory
  to what the container's limit leaves beside everything else in it, and
  an image that would need more is refused with words that say to save it
  smaller. While a decode runs, the server ends it and asks the upload
  again if the container comes near its limit, and two decodes never run
  at once in one container, so `admin.ts import` stays safe beside the
  site. A room import stops whole and says to run it again when the server
  is quieter if it meets the memory limit where, by the server's estimate,
  a quieter server could read the image, or if the decode slot stays taken.
  Otherwise it leaves that image out. The estimate can be off, so an import
  can stop at the same image again. The decoder sets its limit with
  `prlimit` from util-linux, which the image has. A server run from source
  in a container with a memory limit needs it too, or it decodes nothing
  and logs why each time. One on a machine with no memory limit logs that
  once, holds each decode to the memory the machine has available, and
  answers an upload busy when too little is. A map with transparency is
  now kept at up to 37.7 megapixels, such as 6,144 by 6,144, within the
  8,192 pixels a side every map is kept at, and the app draws a WebP map
  with transparency down to that before it uploads it. Maps already
  uploaded keep the copies they have.

**v0.6.4**

- **Longest side of an image**: no setting or format change, and the memory
  limit in the compose files is as before. Each image format now also has a
  longest side, so an image within its pixel limit but with one very long
  side, such as a strip map, can be over it. When the browser can, the app
  draws a token, handout or map picked from the device again at a smaller
  size before it uploads. An image that is still over, or one from a link
  or an image search pick, is refused, and the message says to save it
  smaller. A room import skips such an image and logs it, as it does other
  refused images: save it smaller and upload it again.

**v0.6.3**

- **AVIF images**: no setting or format change. The server no longer reads
  AVIF images. The app converts an AVIF picked from the device before it
  uploads, so that works as before. An AVIF from a link or an image search
  pick is refused, and the message says to save it and upload it from the
  device. A room import skips an AVIF image and logs it, as it does any
  image the server refuses: upload such an image again from the device.

**v0.6.2**

**v0.6.1**

- **Rolls no player could see, marked for the DM**: change format 71, room
  format unchanged. The DM's Recent rolls and Log now say "Hidden from
  players" on an open roll for a creature no player could see, from what
  was written when the roll was made, so a later change to the scene does
  not move the mark. Rolls made before the update carry no mark and show
  none. Back up the database just before the update, and reload DM pages
  first, then every other open page, since the change format rises and a
  page from before works by the older one until it reloads. Stored changes
  replay as they were made. After a clean stop an older build opens every
  room this version saved, as [Going back to an older
  build](#going-back-to-an-older-build) says for the change format, and
  shows these rolls without the mark. After a crash or a forced stop, an
  older build serves a room with changes at format 71 after its last
  snapshot read-only, as it stood before the first of them, so going back
  then needs the backup taken just before the update. An older build
  refuses to import an export from this version that holds a marked roll.

**v0.6.0**

- **Security fix: text the database cannot store** ([design](design/design.md)):
  no format step. **Every self-hoster should update to this release.** The
  server now refuses text its database cannot store, in messages, request
  bodies and imports, and the apps make their own text storable before they
  send it. If the database still refuses a batch of changes, the room finds
  the change at fault, turns it down for the member who sent it, reloads the
  room's devices once and keeps every other change. The admin room list
  gains `refusedBatches`, and [Refused
  batches](operations.md#refused-batches) names the new log lines. Nothing
  needs setting. An older build handles such text as it did before, so going
  back is not advised.
- **Turn alerts** ([design](design/design-v1-turn-alerts.md)): no format
  step. The update adds the `turn_alert_subscriptions` table, which an older
  build ignores, and four push hosts to docker/squid.conf, which the recipe's
  `restart egress` puts in force. Alerts stay off until you set
  `TURN_ALERTS=1`, and [Turn alerts](#turn-alerts) says what that needs.
  Going back needs nothing beyond a rebuild: the older build sends no
  pushes, and a phone that registered the alert worker keeps it, harmlessly.
  Going back past the squid change, run
  `docker compose -f docker-compose.server.yml restart egress` after the
  rebuild, so squid drops the hosts again.
- **Squeezing walks and traps, and Opportunity Attack notices**
  ([traps design](design/design-v1-traps.md), [notices
  design](design/design-v1-opportunity-attacks.md)): change format 70, room
  format 53. A Large or larger creature that squeezes into a corridor, or
  along one from a squeeze, now sets off only the traps on the squares its
  space wholly covers between its walk's ends, where it could set off one
  past the corridor's south or east wall, or a trapdoor beside it along the
  map's edge. Back up the database just before the update, and reload DM
  pages first, then every other open page, since the change format rises
  and a page from before works by the older one until it reloads. After a
  clean stop an older build refuses any room this version saved a snapshot
  of, and after a crash or a forced stop any room with changes at format 70
  after its last snapshot, so going back needs the backup taken just before
  the update for those rooms. A room only opened and left untouched needs
  nothing.
- **3D models on token pictures** ([design](design/design-v1-token-models.md)):
  change format 69, room format 52. Back up the database just before the
  update, and reload DM pages first, then every other open page, since the
  change format rises and a page from before works by the older one until
  it reloads. Model sheets are assets of a new kind, `model`, which the
  update adds to the database as it starts. After a clean stop an older
  build refuses any room this version saved a snapshot of, and after a crash
  or a forced stop any room with changes at format 69 after its last
  snapshot, so going back needs the backup taken just before the update for
  those rooms. A room only opened and left untouched needs nothing.
- **Spell slots and Hit Point Dice** ([design](design/design-v1-slots.md)):
  change format 68, room format 51. Back up the database just before the
  update, and reload DM pages first, then every other open page, since an
  old page shows no classes, spell slots or Hit Point Dice. After a clean
  stop an older build refuses any room this version saved a snapshot of,
  and after a crash or a forced stop any room with changes at format 68
  after its last snapshot, so going back needs the backup taken just before
  the update for those rooms. A room only opened and left untouched needs
  nothing.
- **A creature falls once a step** ([design](design/design-v1-floors.md)):
  change format 67, room format 50 as before. Back up the database just
  before the update. When both tokens of one character fall in one step,
  through an opening or a trapdoor, the DM now gets one fall card that names
  both, and its Apply takes the damage and Prone once. A player's Undo of a
  fall now keeps its card for a creature the undo leaves on the floor below,
  such as a rider the DM hid or took off its mount after the fall, where it
  used to remove the card whole. A creature squeezed along the map's edge
  that climbs, falls or drops through a trapdoor now stays squeezed where its
  full space would leave the floor, where it used to land full size, half off
  the map, or stay standing on a trapdoor along the east or south edge. Cards
  made before the update stay as they were, and stored changes replay as they were made. After a clean stop an
  older build opens every room this version saved, as [Going back to an older
  build](#going-back-to-an-older-build) says for the change format. After a
  crash or a forced stop, an older build serves a room with changes at format
  67 after its last snapshot read-only, so going back then needs the backup
  taken just before the update.
- **Trap cards per creature, and squeezes along the map's edge**
  ([design](design/design-v1-traps.md)): change format 66, room format 50 as
  before. Back up the database just before the update, and reload every open
  page after it, DM pages first: a DM page from before the update cannot apply
  a trap's card, which it reads as "It was settled meanwhile.", until it
  reloads. Apply on a trap's card now settles only the creatures the group
  save reached, so a creature the trap hit that was moved to another scene
  stays on the card until the DM applies it or dismisses the card. On square
  maps the map's edge counts as a wall for squeezing, so a creature squeezes
  into a corridor along the edge as it would between two walls. Stored changes
  replay as they were made. After a clean stop an older build opens every room
  this version saved, as [Going back to an older
  build](#going-back-to-an-older-build) says for the change format. After a
  crash or a forced stop, an older build serves a room with changes at format
  66 after its last snapshot read-only, so going back then needs the backup
  taken just before the update.
- **Version 8 ids** ([design](design/design-v1-player-limits.md)): room
  format 50. The app adds a `sealed_since` column to `server_facts` at
  start, which older builds leave alone. Devices make the ids of new things
  as version 8 ids, under a key the room sends each member. As a room first
  loads on this version, some of the ids it holds change, so that load takes
  longer in a big room, and a draft open on a DM's device across the update,
  in the journal, the monster editor, a group save or the encounter builder,
  may no longer find a thing it names. Finish open drafts before the update.
  A DM's change made while the server is down for the update and sent once
  it is back, such as a move of a creature or an area only the DM sees, still
  lands on that thing while the room stays loaded after that first load, for
  up to 12 hours. One sent after the room has closed again is refused without
  a word, and the thing stays where it was, so let every DM page settle
  before stopping the server. Drawings, creatures and kept rulers stack in a
  new order. From an hour
  after this version first runs, an old page that adds a new thing reads
  "This page is out of date. Reload it, then add that again." until it
  reloads, so reload every open page right after the update. Once this
  version has stored a room, an older build refuses it, so going back needs
  the backups taken just before the update.

**v0.5.0**

- **The desktop app** ([design](design/design-v1-local-app.md)): room format
  49, change format 65, the same as v0.4.0, so no format step and no data
  migrates. A hosted server needs no action. The app server's local mode
  starts only with `RACCOON_MODE=local`, which the desktop app sets and a
  hosted server leaves unset, and every local-mode rule (plain HTTP cookies,
  the host and peer checks, the refused settings) is off without it. Local
  mode refuses `PUBLIC_ORIGIN`, the egress proxies, Turnstile, the admin
  password and `TRUST_CF_CONNECTING_IP=1`. The admin script gains
  `--no-schema` and `--json`, which change nothing for a hosted server that
  leaves them out. Each release now also carries the desktop installers,
  which [The desktop app](#the-desktop-app) covers.
- **A player's move ends inside the scene**: no format step, since stored
  moves replay as they were made. The server now refuses a player's move,
  seat or get-off that would end a token past the scene's edge, with "a move
  ends inside the map". A token that stays where it stands is never refused,
  so one the DM parked past the edge can still change its height or facing,
  and the DM's own moves stay free. A page opened before this release may
  still offer such a drop and shows the refusal until it reloads, so reload
  every open page after the update, table displays included.

**v0.4.0**

- **Walks end with their turn, and the stored bound**
  ([design](design/design-v1-player-limits.md)): room format 49, change
  format 65. Back up every room before the update. A creature's walk now
  ends with its turn, kept in the fight's history for Previous, and a mount
  that leaves its rider's turn loses its walk, so getting back on starts a
  fresh one. A room saved mid-turn drops the walks of creatures outside the
  turn at its first change on this version. A condition the DM hides reads
  to players as removed, and showing it again as added. The room's size
  limit counts the turn's walks in one fixed share of about 0.3 MiB, fight
  or not, and no longer counts the fight's history, so a fight's start sets
  no room aside. The room also keeps more of its size limit for what the
  players add, by its settings and roster (was 1 MiB): 2.25 MiB for a table
  of up to six with "Who can move any token" set to "No one" and "Players
  can apply damage and healing" off, 2.75 MiB with either on, and up to 3.5
  MiB with 50 members. So the DM's new things stop sooner, at 8.25 MiB of
  the room's 11 MiB for such a table (was 9.5 MiB). In a room already past
  that at the update, the DM's new things, edits that add and turning either
  setting on read "Not saved. The room is full: it keeps the rest for what
  the players add.", while the players' adds and all play go on. Where a
  room's saved size passes 17 MiB, each change's
  save drops its oldest DM-only log lines that the log archive already
  holds, then its oldest turn history steps, until it fits. The server logs
  "room is past its stored bound and has nothing left to shed" once a load
  where nothing is left to drop. Reload DM pages first, then every other
  open page, table displays included. An older build refuses every room and
  backup this version has saved, so going back needs the backups taken just
  before the update. A room file over 16 MiB, up to 17.5 MiB, imports only
  on this version or later.
- **Openings between floors** ([design](design/design-v1-floors.md)): room
  format 48, change format 64. No data migrates, since a room saved before
  reads as it did and its changes replay as they ran. Until it reloads, an
  old page draws an opening's ends as ladders and may offer Go up or Go down
  there, which the server refuses, and shows a creature that fell over a
  hole where it was dropped until the server's answer moves it. It offers
  no Fly up or Fly down, and an old DM page has no Opening kind, Hidden
  switch or fall cards. Reload DM pages first, then every other open page,
  table displays included. A room is saved in the new format with its first
  change on this version, so an older build refuses every room and backup
  this version has saved, openings or not. A room whose first change of
  version 64 is not yet saved that way opens read-only in an older build, as
  it stood before that change, as at version 63. Going back needs the
  backups taken just before the update.
  The room's size limit also holds room ahead for what drops and falls
  write: about 30 KB for each scene with a pit or a trapdoor, and about
  87 KB in a room with any opening, trapdoor or fall card, so such rooms
  reach the limit sooner.
  From version 64 a creature a move drags along ends on its own squares or
  hexes, inside the scene and off every creature that holds it. Otherwise it
  takes the nearest full-size spot in its holder's reach that a step reaches
  through no wall, or is let go where its walk last held. Drags stored at
  change format 63 and earlier replay as they ran.
- **A fight's room** ([design](design/design-v1-player-limits.md)): no
  format step. A fight's start meets the room's size limit as any new thing
  does, and from change format 65 no reading counts its turn history (see
  the first note). No data migrates.
- **Rider seats and hex walks** ([design](design/design-v1-attach.md)):
  change format 63. A move may carry where a rider was dropped. Creatures in
  single file on hexes hold their height until the holder lands, step
  straight onto the holder's start from beside it where the other way ends
  out of reach, and step off their holder at a trap's stop where a clear
  spot in reach is left. A creature taken round a loop back to where it
  started meets the traps and areas on the way, and one that walks such a
  loop itself counts its feet on its turn. No data migrates, and changes
  saved before replay as they ran. Until it reloads, an old page
  sends no seat, so a rider lands on her usual seat. An older build cannot
  replay version 63 changes: it serves a room with any after its last save
  read-only, as it stood before the first of them. Going back needs the
  backups taken just before the update for such a room.
- **Single file hex by hex** ([design](design/design-v1-attach.md)):
  change format 62. A creature dragged in single file on hexes now walks
  onto the hex its holder sets out from and on along the holder's own hexes,
  so it follows a holder squeezed in a corridor one hex wide round a turn.
  No data migrates, and changes saved before replay as they ran. Until it
  reloads, an old page plans such a drag by the old rule, so it can hold a
  drag the server would take, and the server's answer moves the tokens
  where they go. An older build refuses version 62 changes, so going back
  needs the backups taken just before the update for a room with changes
  after its last save.
- **Player limits** ([design](design/design-v1-player-limits.md)): room format
  47, change format 61. The app adds the `room_ids` and `server_facts` tables
  and an `ask` column on `roll_receipts` at start, which older builds leave
  alone. `room_ids` keeps the ids of new things for up to 12 hours, and the
  daily cleanup deletes older rows. As a room first loads on this version,
  each Unconscious condition a DM had hidden or edited becomes an ordinary
  condition, and the scenes whose remembered maps have shared the room's free
  space since the map discovery update or an import get fixed shares of 1.5
  MiB together, at most 192 KiB a scene, so in a room with many such scenes a
  remembered map may forget its oldest ground once. The room's first saved
  change removes each area or kept ruler a player left on a creature that
  player can't see. A room's stored state can now reach about 15.2 MiB and a
  DM's snapshot about 12.6 MiB, so the server holds up to 18 MiB for one slow
  device (was 7 MiB). A room over its size limit logs "room is over its far
  size limit: creates and growing edits are refused until it is smaller" as it
  loads. New ids are checked against the server's clock: a clock set back to
  before this version first loaded a room refuses every new thing until it
  passes that time again, and each room logs "the ids cutover is ahead of the
  server's clock: check the clock" as it loads. Until it reloads, an old page
  may have what it adds refused with "This page is out of date. Reload it and
  try again." and can't hide or edit the Unconscious that 0 HP adds, and an
  old DM page can't load a room that is over its size limit. Reload every open
  page, table displays included. Once this version has saved a change to a
  room, an older build refuses that room and its backups, so going back needs
  the backups taken just before the update.
- **Creature numbers** ([design](design/design-v1-creature-numbers.md)):
  room format 46, change format 60. A creature now takes its number when the
  party first sees it beside another creature of its name, creatures whose
  names are hidden are numbered under the name players read, and the DM's
  board shows the number a creature the party has not seen would take, in
  brackets. Numbers on creatures the party can see on the players' scene when
  a room first loads on this version stay, for up to 100 creature names a
  scene, and every other creature takes a number when the party sees it.
  Until it reloads, an old DM page shows a creature the party has not seen
  with no number and a disguised one without the name players read. Reload DM
  pages first, then every other open page. A room with a scene the reserve
  for numbers puts over its size limit logs "a scene is over its size limit
  once creature numbers are reserved" with the room's and the scene's ids
  as it loads, and that scene refuses changes that grow it until something
  on it is removed. An older build refuses every room and backup this
  version has saved, so going back needs the backups taken just before the
  update.
- **Clock**: log lines are now numbered by the server's clock, so keep the
  clock right. A room whose numbers are ahead of the clock logs a warning
  when it loads, and a backup dated more than 5 minutes after the clock is
  refused. No data migrates. Reload any DM page left open across the update:
  until it reloads, its turn cards may flicker at a turn change and an action
  tapped in that moment is refused.
- **Floors from files and dungeons, and the ruler over stairs**
  ([design](design/design-v1-floors.md)): room format 45, change format 59. No
  data migrates, since a room saved before reads as it did. Until it reloads,
  an old DM page has no Map choice in the Floors group and no stairs button on
  its ruler, and an old page drops a ruler carried over stairs by a page that
  has reloaded. Reload DM pages first, then every other open page, table displays
  included. An older build refuses every room and backup this version has
  saved, floors from files or not, so going back needs the backups taken just
  before the update.
- **Stairs and ladders between floors** ([design](design/design-v1-floors.md)):
  room format 45, change format 58. No data migrates, since a room without
  stairs reads as before. Until it reloads, an old page draws no stairs or
  ladders and offers no Go up or Go down, and an old DM page has no Between
  floors mode. Reload DM pages first, then every other open page, table
  displays included. An older build refuses every room and backup this
  version has saved, stairs or not, so going back needs the backups taken
  just before the update.
- **Change numbers**: room format 44, change format 57. No data migrates,
  since a room saved before reads as it did, and no page needs a reload. Once
  this version has saved a room, an older build refuses it and its backups
  and exports, except a room this version could only open read-only. An
  older build refuses every export this version makes. Going back needs the
  backups taken just before the update.
- **Several floors in one scene** ([design](design/design-v1-floors.md)): room
  format 43, change format 56. No data migrates, since a scene without floors
  reads as before. Until it reloads, an old page refuses the server's pings,
  rulers and other marks, which now name the floor they are on, and lists each
  floor of a scene as a scene of its own. Reload DM pages first, then
  every other open page, table displays included. An older build refuses
  every room and backup this version has saved, floors or not, so going back
  needs the backups taken just before the update.
- **Time of day light** ([design](design/design-v1-calendar-c2c3.md)): room
  format 42, change format 55. Until it reloads, an old page reads dawn and
  dusk as 6:00 AM and 6:00 PM, and an old DM page shows a scene on Time of
  day as lit by hand. A level that page picks leaves Time of day on, so the
  next change of the clock puts the time's level back. Reload DM pages
  first, then every other open page, table displays included.
- **Time spans** ([design](design/design-v1-calendar-c2c3.md)): room format
  41, change format 54. Until it reloads, an old page shows an effect that
  lasts a length of time as one with no duration, and can't pick a length.
  Reload every open page, table displays included.
- **Secret doors that look like their wall**
  ([design](design/design-v1-maps-vision.md)): room format 40, change format
  53. Until it reloads, an old page draws nothing in Isometric at a hidden
  secret door between a corridor and a raised room. A secret door drawn before
  the update keeps its old look until the DM draws it again.
- **Trap stops beside dark ground and in single file**
  ([design](design/design-v1-traps.md)): change format 52. Until it reloads,
  an old DM page predicts its own trap stops by the old rule, and the
  server's answer moves the tokens where they stop.
- **Single file and seats apart on hexes**
  ([design](design/design-v1-attach.md)): change format 51. Until it reloads,
  an old page plans a drag into a corridor one hex wide with creatures in tow
  by the old rule, so it can hold a drag the server would take, or send one
  whose riders and creatures in tow land elsewhere than its preview shows.
- **Only DM devices play** ([design](design/design-v1-sound-dm-only.md)):
  room format 39, change format 50. Until it reloads, an old DM page shows
  neither the switch nor its reminder. An old player page or table display
  plays nothing while the switch is on, since the server sends it nothing
  about sound. An old table display window in a DM's browser keeps that
  browser's sound until it reloads, so the DM's page stays silent too: reload
  it.
- **Showing players a scene during a blackout**
  ([design](design/design-v1-qol.md)): change format 49. Lifting a blackout can
  name the scene the players must still be on, so the DM menu's show-scene
  item refuses when they have moved. An open page needs no reload.
- **The music queue** ([design](design/design-v1-music-player.md)): room
  format 38, change format 48. Until it reloads, an old page drops the queue
  changes and a run's shuffle.
- **Turned and stretched videos**
  ([design](design/design-v1-video-turns.md)): room format 37, change format
  47. Until it reloads, an old page draws a turned video on its side, and an
  old DM page takes a turned video's still from its own frame.
- **Synced music and sound** ([design](design/design-v1-music.md)): room
  format 36, change format 46. Until it reloads, an old page drops the sound
  library, the playlists and the playback changes.
- **Animated maps** ([design](design/design-v1-animated-maps.md)): room
  format 35, change format 45. Until it reloads, an old page drops a map's
  video and draws its still.
- **Placing a token between squares**
  ([design](design/design-v1-snap-off.md)): room format 34,
  change format 44. Until it reloads, an old page draws a token placed
  between squares on the square the rules count it in, and offers no Place
  freely.
- **Weather** ([design](design/design-v1-weather.md)): room format 33,
  change format 43. Until it reloads, an old page draws no weather.
- **The in-game clock** ([design](design/design-v1-calendar.md)): room
  format 32, change format 42. A fight's end adds its rounds to the clock,
  and a character's Long Rest stamps when it ended. Until it reloads, an old
  page shows no clock.
- **Riders on a mount off the grid** ([design](design/design-v1-attach.md)):
  change format 41. Until it reloads, an old page seats a rider by the
  mount's stored box, so its drop preview can part from where the rider
  lands.
- **Join requests** ([design](design/design-v1-join-requests.md)): no format
  step. The app adds two columns to `rooms` (`join_mode` and
  `player_pw_hash_held`) and the `ask_sessions` table at start, which older
  builds leave alone. A newcomer's page holds its wait open for up to 25
  seconds, so the proxy's read timeout must allow a response at least 30
  seconds, as [step 5](#5-put-https-in-front-of-it) says. Going back needs
  no restore. An older build checks player passwords against the room's
  usual column, which in a room set to Only by asking holds a marker no
  password matches. So in such a room nobody new joins by password and
  nobody can ask, while devices already in stay in. The DM opens password
  joins again on the older build by changing the player password, and coming
  forward again closes them at start and keeps that password for when the
  room leaves Only by asking. An older build does not know a newcomer's ask
  cookie, so it gains nothing there. A server stopped between writing a new
  player's member and signing the device in leaves a member nobody plays,
  which the DM can remove.

**v0.3.0**

- **Roll bounds on Lucky and Bardic Inspiration**: change format 40. Both
  are refused where they would take a rolled answer past 100 dice, 20 parts
  or 100 characters. A roll stored before the update keeps the old bounds, so
  it still loads. An open page that asks past a bound hears the refusal.
- **In lair on a token** ([design](design/design-v1-combat-controls.md)): change
  format 39. A monster placed in its lair takes the tick, and the row's In
  lair switch keeps it in step on the token. Until it reloads, an old page
  joins a creature to a fight with a lair tick from its counts alone. Going
  back needs the backup for a room whose snapshot holds a tick on a token,
  because an older build would send it to the token's owners.
- **Dragging in single file**: change format 38. Dragged creatures follow a
  squeezing holder in single file, its passengers sit apart, and a hidden
  creature in tow stands clear of walls. Until it reloads, an old page plans
  a drag by the old rules, and the server's answer moves the tokens where
  they go.
- **Trap stops on seen ground**: change format 37. A trap stops a creature
  between a walk's ends by the ground every player sees, and a creature on
  hexes clips by the walls the viewer holds. An old page plans a drag by the
  old rules until it reloads, as for change format 38.
- **Riders' seats and trip wires**: change format 36. Riders' seats and trap
  stops keep off the walls between a walk's ends, and a square trip wire
  with older, finer end points can be renamed or edited again. Until it
  reloads, an old page plans a drag for what a rider pulls by the old seat.
  Going back without a clean stop, an older build also refuses a rename or
  an edit of such a trip wire in the stored changes.
- **Reopening an undone group save**
  ([design](design/design-v1-undo-scope.md)): room format 31,
  change format 35. A room from before it gains no group save records. Until
  it reloads, an old DM page applies a group save as before, once, but
  untracked: its page stays locked, and Undo takes the outcome back without
  ever opening that page again.
- **Play and Setup history** ([design](design/design-v1-undo-scope.md)):
  room format 30, change format 34. Until it reloads, an old page's Undo or
  Redo gets a "Reload to use Undo" refusal that takes nothing back, and its
  other queued changes that this build still accepts may still arrive. An
  old page shows no Setup history.
- **Follow-up rules for mounts and traps**: change format 33. A controlled
  ride reads the players' scene even for rows of characters only, a holder
  pick checks the revision it is given, and a reminder or a trap counts a
  center only inside the scene. Reload open pages.
- **Riders and mounts, in three steps** ([design](design/design-v1-attach.md)):
  change formats 32, 30 and 29. A rider gets off a mount that straddles two
  heights on hexes, passengers on a mount that starts its walk squeezed keep
  their own squares, and a rider on a squeezing mount sits on the hexes the
  mount stands on. Until it reloads, an old page seats a rider, plans a way
  down a stair band and searches a rider's way off a mount by the old
  rules, which the server's moves no longer match.
- **Typed damage**: change format 31. Hit point damage and group saves carry
  the incoming parts and the DM's save choices. Until it reloads, an old page
  has no typed input.
- **Hex grids, second part** ([design](design/design-v1-hex-grids.md)): room
  formats 28 and 29, change formats 27 and 28. Walls, difficult ground,
  traps, links, Reveal room, heights, stairs and pits work on hex scenes.
  Until it reloads, an old page reads those on a hex scene by squares.
- **Map discovery** ([design](design/design-v1-map-discovery.md)): room
  format 27, change format 26. Players' memory of the map starts empty in a
  room from before it, and the first load marks every scene that was played.
- **Hex scenes** ([design](design/design-v1-hex-grids.md)): no format step.
  The update adds the settings that make a hex scene (Grid on new scenes,
  the new scene form's Grid row and a scene's Grid shape). Until it reloads,
  an old page treats a hex scene as squares: it draws and snaps to the wrong
  grid and counts distances wrongly. Scenes made before the update stay
  squares.

**v0.2.0**

- **The isometric view** ([design](design/design-v1-isometric-view.md)):
  room format 26, change format 25. Until it reloads, an old page has no
  View button, and an old table display drops what a DM in Isometric shows
  it, so Follow the DM stands still there.
- **Hex grids, first part** ([design](design/design-v1-hex-grids.md)):
  room format 25, change format 24. The settings that make a hex scene came
  later, in v0.3.0.
- **Per-player sight** ([design](design/design-v1-per-player-vision.md)):
  room format 24, change format 23. A room from before it keeps the whole
  party's sight on every scene.

**Before v0.1.0**

- **The dragon turtle's id**: room format 14, change format 10. Its SRD id
  `dragon-tur-t-le` became `dragon-turtle`, and rooms, backups and stored
  changes from before it take the new id as they load. Until it reloads, an
  old page finds no stat block for a dragon turtle. A dragon turtle an old
  DM page places, saves in an encounter or gives an image is stored under
  the new id, so it has its stat block once the page reloads.
- **The D&D Beyond import**: no format step. The update adds
  `character-service.dndbeyond.com` to docker/squid.conf, which the recipe's
  `restart egress` puts in force. Going back past it, run
  `docker compose -f docker-compose.server.yml restart egress` after the
  rebuild, so squid drops the host again.
- **Dice rolled on the server** ([design](design/design-v1-dice.md)):
  room format 11, change format 7. The app adds the `roll_receipts` table at
  start, which older builds leave alone. Until it reloads, an old page has
  no Dice panel and shows each roll as an empty line in the Log.
- **Companion stat blocks**
  ([design](design/design-v1-companion-stat-blocks.md)): room format 10,
  change format 6. Until it reloads, an old page fails on the first change
  to a companion's stat block it receives, and DM pages and the pages of
  that companion's players receive them. A DM's room snapshot can now be up
  to 6 MiB, 3 MiB more than before for the stat blocks, so a DM's page may
  take a few seconds longer to load a room that holds many.
- **PDF handouts** ([design](design/design-v1-pdf-handouts.md)):
  room format 9. Until it reloads, an old page shows only the first page of
  a handout of several pages, and an old DM page cannot upload a PDF.
- **Heights on rulers** ([design](design/design-v1-heights-readout.md)): no
  format step. Ruler stops stand on raised ground. Until it reloads, an old
  page does not show live rulers that carry heights, and reads kept ones as
  if on flat ground, so its numbers differ from everyone else's.

## Backups

The `backup` service backs up every night at `BACKUP_AT` (04:00 by default)
in the server's `TZ`, onto the `raccoon_raccoon-backups` volume. Each run
dumps the database with `pg_dump`, reads the whole dump back, lists the
images the dump names and copies the ones the volume lacks. Only a run that
passed every step writes the completion record (`<name>.good`) that makes
the dump count. It keeps the newest 7 good backups and the newest of each of
the last 4 weeks, and the images all of them need. A run that cannot finish
(the disk too full, a dump that fails) deletes nothing, so the last good
backup always remains. It always leaves 2 GiB free on the disk for the app
and postgres. The admin page shows the last run and warns when the last one
was not good or no good one has run for 36 hours.

The dumps hold everything in the database: every room, the password hashes
and the sealed player passwords (which only `ROOM_SECRET_KEY` opens). They
are as private as the database volume. Keep `ROOM_SECRET_KEY` somewhere
safe too: a restore on a new server needs the same key for DMs to see their
player links.

The app never deletes an image file at once. A deleted room's files, and
whatever cleanup removes, wait 48 hours in a `trash` folder on the image
volume, so a backup that is running always finds them. Cleanup runs in the
app once a day, starting 10 minutes after it starts: it deletes scene
thumbnails a day after their scene stops using them. The first run after a
start, and every seventh after that, also deletes the files no database row
names. DMs delete the rest from their image library, where unused images
are marked "Not in use".

### Run one now

Before an update, or whenever you like:

```bash
cd ~/raccoon-vtt
docker compose -f docker-compose.server.yml exec backup sh /backup/backup.sh once
```

It prints one line with the backup's name, such as
`backup raccoon-2026-10-14-090000-abcd1234: good, 52431 byte dump, 3 images copied`.
Only `good` after the name is a whole backup. `failed` and `partial` come with
the reason, and `A backup is running.` means that another run has not ended
yet. Each of those three ends with an error, so nothing chained after it with
`&&` runs.

### Sizing

The backups volume holds about the image volume's size plus 11 dumps, and
each run keeps 2 GiB free. Before the first backup, see how big both are,
and how much the disk has free:

```bash
cd ~/raccoon-vtt
docker compose -f docker-compose.server.yml exec raccoon du -sh /data/assets
docker compose -f docker-compose.server.yml exec postgres psql -U raccoon -d raccoon -Atc "select pg_size_pretty(pg_database_size('raccoon'))"
df -h /var/lib/docker
```

A dump is a fraction of the database's size. If the disk cannot hold the
image volume twice plus 2 GiB, the runs end as partial and say so in the log
and on the admin page.

### Copy the backups off the server

The backups live on the same disk as everything else, so a failing disk takes
them too. Now and then, copy the volume somewhere else:

```bash
cd ~/raccoon-vtt
docker compose -f docker-compose.server.yml exec -T backup tar -C /backups --exclude='*.part' -cf - . > raccoon-backups-$(date +%F).tar
```

Then move the file off the server, for example with `scp` from another
machine, and delete it here.

### Restore

A restore replaces the whole database with a backup's and puts back the
images it needs. List the good backups:

```bash
cd ~/raccoon-vtt
docker compose -f docker-compose.server.yml exec backup ls /backups
```

The names ending in `.good` are the good ones. Use a name without its
ending, such as `raccoon-2026-10-14-090000-abcd1234`.

On a new server, first follow steps 1 to 3 of Deploying, with the same
`ROOM_SECRET_KEY` in `.env`, and wait until `raccoon` is healthy. That
creates the image volume owned by the app and sets up the database. Then
put the copied backups onto the new backups volume:

```bash
cd ~/raccoon-vtt
docker compose -f docker-compose.server.yml exec -T backup tar -C /backups -xf - < raccoon-backups-2026-10-14.tar
```

Then, on either server, in this order:

1. Stop the app:

   ```bash
   docker compose -f docker-compose.server.yml stop raccoon
   ```

2. Restore. Replace the name with the backup's:

   ```bash
   docker compose -f docker-compose.server.yml --profile restore run --rm restore sh /backup/backup.sh restore raccoon-2026-10-14-090000-abcd1234
   ```

   It waits for nothing: if a backup is running it says so, and you run it
   again later. It ends with `Restored ...` when it worked. If it says the
   image volume is not the app's yet, or that the backup service has not
   started, start the stack once with
   `docker compose -f docker-compose.server.yml up -d`, then go back to step 1.

3. Start the app and wait until `raccoon` shows `(healthy)`:

   ```bash
   docker compose -f docker-compose.server.yml start raccoon
   docker compose -f docker-compose.server.yml ps
   ```

4. Run a backup, which rebuilds the backup log the admin page reads:

   ```bash
   docker compose -f docker-compose.server.yml exec backup sh /backup/backup.sh once
   ```

Until step 4, the admin page warns that there is no good backup. A backup
started before step 3 stops with "The database has no backup log yet",
which is expected on a new server.

### The drill (once)

Check once that restores work, before you need one, at a time nobody plays:

1. Make a test room and add an image to it. Then back up, and note the name
   the backup prints (A):

   ```bash
   cd ~/raccoon-vtt
   docker compose -f docker-compose.server.yml exec backup sh /backup/backup.sh once
   ```

2. Delete the test room, as its DM or on the admin page, and back up again
   with the same command (B).
3. Restore A with the four steps above. The test room is back, and its image
   shows.
4. In the test room, upload a new image, and delete the restored one from
   the image library (it says "Not in use" once no token wears it). The
   delete moves the restored file to the trash, so this lists a folder named
   for today's date in UTC:

   ```bash
   docker compose -f docker-compose.server.yml exec raccoon ls /data/assets/trash
   ```

5. Back up again, then check that B still restores, into a scratch database
   so the live one is untouched. Replace the name with B's:

   ```bash
   docker compose -f docker-compose.server.yml exec postgres createdb -U raccoon drill
   docker compose -f docker-compose.server.yml --profile restore run --rm -e PGDATABASE=drill restore sh /backup/backup.sh restore raccoon-2026-10-14-090000-abcd1234
   docker compose -f docker-compose.server.yml exec postgres dropdb -U raccoon drill
   ```

   The second command ends with `Restored ...`.

Then do it once more on a fresh server, following the new-server steps from
`docker compose -f docker-compose.server.yml up -d`.

### By hand

For a one-off copy outside the backup service, these two commands still
work while the site is up. Back up the database first, then the images: an
image saved without its database row is harmless, but a row whose image is
missing shows a broken picture.

```bash
cd ~/raccoon-vtt
docker compose -f docker-compose.server.yml exec -T postgres pg_dump -U raccoon -d raccoon --format=custom > raccoon-db-$(date +%F).dump
docker compose -f docker-compose.server.yml exec -T raccoon tar -C /data/assets --exclude=./tmp --exclude=./trash -czf - . > raccoon-assets-$(date +%F).tgz
```

## The desktop app

The desktop app runs four programs on one computer. A shell (Electron) holds
the window, the tray icon and the updater. A supervisor, which runs under
the bundled Node 24 renamed `raccoonvtt-server` so Task Manager and firewall
prompts name the app, owns the data folder, starts PostgreSQL 17, runs the
backups and restores, and starts the app server. The app server is the same
`server/main.ts` a hosted server runs, in local mode, and is the only
program players reach. PostgreSQL listens on this computer's loopback
address only, on a free port it picks at each start, so a PostgreSQL that
already runs on 5432 never matters.

A hosted server leaves `RACCOON_MODE` unset. `local` is the desktop app's
own mode, which refuses `PUBLIC_ORIGIN`, the egress proxies, Turnstile, the
admin page and `TRUST_CF_CONNECTING_IP=1`.

It runs on Windows 10 or 11 (x64), macOS 15 or later (Apple silicon and
Intel), and Linux with glibc 2.36 or later (x64 and arm64). The
[README](../README.md#run-it-on-your-computer) has the download and the steps
for the unsigned installers.

### Where the data lives

Every start takes a lock on the data folder, so a second copy of RaccoonVTT on
the same folder stops with "RaccoonVTT is already running with this data
folder." The folder is:

| System | Data folder |
| --- | --- |
| Windows | `%LOCALAPPDATA%\RaccoonVTT\data` |
| macOS | `~/Library/Application Support/RaccoonVTT/data` |
| Linux | `${XDG_DATA_HOME:-~/.local/share}/RaccoonVTT`, shared by the AppImage and the deb |

`--data <folder>` or the `RACCOON_DATA_DIR` environment variable names
another. The window's **Show data folder** and **Show logs** open it. It
holds:

- `postgres/`, the database cluster.
- `assets/`, the uploaded images, map videos and sounds.
- `backups/`, described below.
- `logs/`, with `server.log`, `supervisor.log`, `shell.log` and
  `postgres.log`, each kept to 10 MB with 5 kept.
- `secrets.json`, which holds `ROOM_SECRET_KEY` and the database password.
  The data folder is mode 0700 and `secrets.json` 0600 on macOS and Linux,
  and Windows keeps the per-user ACL of `%LOCALAPPDATA%`. Neither secret
  reaches a log, the window or a backup.
- `settings.json`, with these keys:

  | Key | Default | What it does |
  | --- | --- | --- |
  | `port` | unset | The port, from 1024 to 65535. The first start picks 3170 or the next free port and saves it. The window's **Change port** changes it. |
  | `networkPlay` | `true` | **Players on this network can join**. Off, the app server answers only this computer. |
  | `checkUpdates` | `true` | **Check for updates once a day**. |
  | `openBrowser` | `true` | **Open my browser when RaccoonVTT starts**. |
  | `animatedMaps` | `true` | Map videos. A hosted server starts with them off because of a CDN's terms and metered bandwidth, and a home computer has neither. |
  | `roomSound` | `true` | Uploaded sound, on for the same reason. |

  Quit RaccoonVTT before editing the file by hand. A file that cannot be read
  is replaced by the defaults and kept as `settings.json.bad`, and a key this
  version does not know is kept, so going back to an older version and
  forward again loses no setting.
- `restore.json`, only while a restore runs.
- `postgres-link.json`, on Windows, when the folder's path is not plain
  ASCII, as under a user name with an accent or in another script.
  PostgreSQL's Windows programs can't open every such path, so RaccoonVTT
  gives them a junction to the folder, in a folder of your own inside
  `C:\ProgramData\RaccoonVTT`. The installer makes that folder, and no other
  user can open yours. The junction's name comes from your account and the
  data folder's real path, so every start finds the same one, through any
  shortcut or spelling of the path, and a lost `postgres-link.json` is made
  again from it. If both are gone while the folder holds a database, the
  start stops and asks you to put `postgres-link.json` back from a copy of
  the data folder. A moved or copied data folder gets a junction of its own.

### Desktop backups

The window's **Backups** card lists them. A backup runs on **Back up now**,
before an update (below), and in the background: once the server is up, and
again every 24 hours while RaccoonVTT runs, whenever the newest good backup
is more than a day old. It is not a nightly job, so a computer that is off
at night backs up the next time it runs.

Each backup is a consistent dump of the database taken in one transaction,
read back whole before it counts, plus every image the dump names, copied
into one store that all backups share. A backup that fails deletes nothing.
Retention keeps the newest 7 daily or by-hand backups, the newest of each of
the last 4 weeks, and the newest 3 made before an update, and it prunes the
images that no kept backup lists. A backup always leaves 2 GiB free on the
disk and ends as partial when it cannot.

A backup holds no secrets and no settings. `ROOM_SECRET_KEY` stays in
`secrets.json`, so after a restore on the same computer DMs still see their
player links. **Show backups folder** opens `backups/`.

**Restore** puts back the database and the images of one backup, and loses
every change made since it. Players are disconnected while it runs, and
**Rooms on this computer** and **Back up now** refuse with "Not during a
restore". Restore needs free space of the backup's database size plus
2 GiB, and refuses a backup that a newer version made or one whose images are
missing from the store. It builds the restored database beside the live one
and swaps them by renaming, so the original is dropped only once the restored
data is complete and in place. A restore that is cut off by a crash or power
loss is finished or undone at the next start, and the window says which:
"A restore was interrupted, and nothing changed." or "The restore of the
backup from <date> finished." The live data is either the old or the
restored, whole.

### Updates and going back

RaccoonVTT checks GitHub for a newer release at start and once a day, sending
only the request and a `RaccoonVTT/X.Y.Z` user agent. The window shows a
banner when one is out. The same check compares the response's date with the
computer's clock and warns past 2 minutes, since the log numbers its lines
by that clock.

- On Windows and for the AppImage, **Install and restart** downloads the
  update, stops the app server and PostgreSQL cleanly, and runs the
  installer. The installer first asks the running copy to quit, waits up to
  60 seconds for RaccoonVTT's own programs under its folder, and ends any
  left. The
  updater downloads over HTTPS from the release and checks each installer's
  SHA-512 from the release's `latest*.yml`. It refuses downgrades and
  prereleases and does not check the Sigstore bundles, so a compromised
  GitHub account could ship an update, as it could ship an image.
- On macOS and for the deb, which cannot update themselves, the banner's
  **Download** opens the release page.

The first start after an update takes a backup labeled "Before the update to
X.Y.Z" before it touches the data. If that backup fails, nothing starts, and
the window offers **Try again** or **Start without a backup**, which asks
first, since going back would then lose every change since the last backup.

Going back is stricter than the server's rules in
[Going back to an older build](#going-back-to-an-older-build). The database
records the app version, the room format and the change format that last
ran over it. When either format is newer than the build you are running,
nothing starts, and the window names the version that wrote the data and
offers **Download the latest version** and **Restore a backup**. That list
holds only the backups this version can read, the before-update backup among
them. Restoring it brings back its own record, so this version then starts,
and every change since that update is lost. With no readable backup left,
the window offers only the download. Any format step blocks going back, even
where a server allows it after a clean stop. An older build whose formats
match starts normally. A data folder made by another PostgreSQL major than
the build ships is refused in the same way, with words that name both.

### Moving rooms and removing it

Room export and import move a room between the desktop app and a server, as
between two servers: **Download a backup** in Room settings, and **Import
from a backup** on Home. The data folder is not portable across systems or
PostgreSQL majors.

Removing the app leaves the data folder, whichever way it goes: the Windows
uninstaller, dragging the app to the Trash, `apt remove` or deleting the
AppImage. The Windows uninstaller also removes the firewall rule, and leaves
`C:\ProgramData\RaccoonVTT` and the junctions in it. To delete your rooms,
or copy them, use **Show data folder**.

### What the desktop app guarantees

Only devices with a private network address can open RaccoonVTT, and only
while Players on this network can join is on. Rooms can be made only on this
computer. The database, backups and settings are reachable only from this
computer. Nobody can see a room without its link or password or the DM
letting them in, and a room's password is guarded only by a limit on guesses
from each address, so pick a long one. The connection isn't encrypted:
someone on your network who can watch or change its traffic can read a
password, change what a device shows, or take over a player's or DM's
session. Use it on a network you trust, open your DM link only on this
computer when you can, and turn the switch off on any other network.

The facts behind those words:

- With the switch on, the app server listens on every IPv4 address and closes
  any connection from outside the private ranges of RFC 1918 before it reads
  a request. A forwarded port, a public address, carrier-grade NAT, Tailscale
  and link-local addresses are all refused. A private address proves a device
  is on some private network, not on this Wi-Fi: a routed private network,
  a VPN or a proxy can present one, so the network the computer is on has to
  be one you trust. With the switch off, it listens on this computer only.
- Every request must name a host this computer answers to, so a domain
  pointed at this computer by an attacker gets `421`. Every unsafe request and
  WebSocket upgrade must come from this computer's own origins, and
  `Origin: null` is never allowed.
- Room creation and import accept only a request whose socket address is
  loopback, checked before the body is read. The window's controls travel by
  Electron's own channel to the supervisor, which nothing on the network can
  reach.
- Players join with the room's link (`/r/<id>#pw=<password>`, the password in
  the fragment, so it never reaches a request line or a log) or with its ID
  and password. Local mode has no Turnstile keys, so guessing a password is
  limited per address only, and a device on a network can take many
  addresses. A password found on the common list is refused.
- Session cookies are HttpOnly and SameSite=Strict, without Secure, which
  plain HTTP needs. A cookie belongs to a host name and not a port, so any
  other service on this computer, at `localhost` or its network address, on
  any port, receives the RaccoonVTT cookies the visitor's browser holds.
- A session is a bearer token. A captured DM cookie or DM link is full
  control of that room, deleting it included. That covers a DM link opened on
  a tablet over the network. The DM's own browser reaches the app server by
  `localhost`, which never leaves the computer.
- A person on the network who is not a player can open the address and see
  Home, the join pages, the starter art and `/healthz`. With a room's ID
  they see its name and can ask to join, which the DM can turn away. They
  cannot create or import rooms, reach the database or use the window.
- On Windows, which labels each network Public, Private or Domain, the app
  server listens on this computer only whenever the network carrying the
  address players are shown is Public or Domain, has no profile, or the
  reading of it is stale, whatever the switch says, and the window explains
  why. On another network this computer is on, the private-only firewall
  rule keeps players out, so leave Windows Firewall on. macOS and Linux have
  no such label, so there the switch alone decides.
- The Windows installer adds one Windows Firewall rule for the app server's
  program on private networks, and Windows blocks it on public and domain
  networks. The macOS application firewall is off by default, and when on it
  asks once per build. On Linux, with a firewall running, allow the port
  with `sudo ufw allow 3170/tcp`.
- The window loads only its own page under a strict content security
  policy, with no Node access, and the shell checks every call it makes.
  The Electron fuses that run Node from an environment variable or a
  debugger argument are off.
