import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { generatePassphrase } from "#shared/passphrase.ts";
import { Button } from "../components/Button.tsx";
import { Checkbox } from "../components/Checkbox.tsx";
import { Dialog } from "../components/Dialog.tsx";
import { buttonLook } from "../components/looks.ts";
import { Card, ErrorText, Field, Page } from "../components/Field.tsx";
import { Icon } from "../components/Icon.tsx";
import { Notice } from "../components/Notice.tsx";
import { Help } from "../components/Panel.tsx";
import { QrCode } from "../components/QrCode.tsx";
import { Segmented } from "../components/Segmented.tsx";
import { besideCheck, CHECK_WAIT, useTurnstile } from "../components/Turnstile.tsx";
import { entryFitNote } from "../features/device/fit.ts";
import { setUiScale, UI_SCALES, uiScaleLabel, useChosenUiScale, useUiScale, type UiScale } from "../features/device/settings.ts";
import { linkCopied } from "../features/dm/controls.tsx";
import { weakPasswordText } from "../features/dm/invite.ts";
import { PlayerLinkShare } from "../features/dm/PlayerLinkShare.tsx";
import { DOCS_PATH } from "../features/guide/docs.ts";
import { ImportRoomCard } from "../features/settings/ImportRoomCard.tsx";
import { api, ApiError, type LocalServerConfig } from "../lib/api.ts";
import { copyText, SELECTED_NOTE, type CopyResult } from "../lib/clipboard.ts";
import { useLocalConfig, useShareOrigin } from "../lib/shareOrigin.ts";
import { rememberedName, rememberName } from "../lib/device.ts";
import { checkStanding, forgetRoom, readKnownRooms, refreshRoom, rememberRoom, takeHomeNotice, type KnownRoom, type RoomStanding } from "../lib/knownRooms.ts";
import { parseClaimInput, pastedClaim } from "../lib/links.ts";
import { focusHeadingWhenDrawn, navigate } from "../lib/navigation.ts";
import { offerLinkPassword, readJoinInput } from "../lib/playerLink.ts";
import { formatRoomId, roomPath } from "../lib/roomId.ts";
import { theme } from "../lib/theme.ts";
import { DmLinkEntry, openClaim } from "./DmLinkEntry.tsx";
import { TableDisplayCard } from "../features/display/HomeCard.tsx";
import { forgetTurnAlerts, useTurnAlertsLeavePending } from "../features/turnAlerts/status.ts";
import { TURN_ALERTS_LEAVE_PENDING } from "../features/turnAlerts/words.ts";

const MIN_PASSWORD = 8;

type CreatedRoom = { roomId: string; dmLink: string; password: string };

/**
 * Home (design section 14.1): the rooms this device has been in, then what
 * else a visitor can do here (HomeCards). The installed app opens here, and
 * "Leave room" comes back here, so the list saves retyping a room ID.
 */
export function Home() {
  const [created, setCreated] = useState<CreatedRoom | null>(null);
  // Taken once per visit, so it is not shown again after a reload or a return.
  const [notice] = useState(takeHomeNotice);
  const leavePending = useTurnAlertsLeavePending();
  // Until /api/config answers the cards show, since a hosted server is the common case and a flash of the other state is worse.
  const { local } = useLocalConfig();
  if (created) return <DmLinkReveal {...created} />;
  return (
    <Page>
      <HomeHeader tagline="A virtual tabletop for your group." />
      {notice ? <Notice role="status">{notice}</Notice> : null}
      {leavePending ? (
        <Notice tone="warning" role="status">
          {TURN_ALERTS_LEAVE_PENDING}
        </Notice>
      ) : null}
      <HomeCards local={local} onCreated={setCreated} />
      {/* Last and quiet: the written docs are for reading before or after a game, not part of joining or creating a room. */}
      <Button variant="quiet" block onClick={() => navigate(DOCS_PATH)}>
        Docs
      </Button>
    </Page>
  );
}

/**
 * Home's cards, in the order of who needs them: the rooms this device
 * knows, then a player's way in, then the TV's, then the DM's. Joining
 * comes first, since a table has several players and one DM, and the TV's
 * card before the long create form, where a computer still shows it
 * without scrolling. `local` is the desktop app's part of /api/config, or
 * null on a hosted server.
 */
export function HomeCards(props: { local: LocalServerConfig | null; onCreated(created: CreatedRoom): void }) {
  const { local, onCreated } = props;
  const createHere = local?.createHere !== false;
  return (
    <>
      <YourRooms />
      <JoinCard />
      <TableDisplayCard />
      {createHere ? <CreateCard onCreated={onCreated} /> : <OtherDevice hostPage={local.hostPage} />}
      <DmLinkEntry
        hint="For a DM on a new device: paste the DM link you saved, or an invite from another DM device. Players use the player link."
        foot={<Help>Tip: on iPhone, a Home Screen app keeps its own sign-in. Open it, then join with the player link, or sign in as DM here.</Help>}
      />
      {createHere ? <ImportRoomCard onImported={onCreated} /> : null}
    </>
  );
}

/**
 * What replaces the create and import cards on a device that is not the
 * computer running the desktop app, which alone makes rooms
 * (docs/design/design-v1-local-app.md 5). When this is that computer opened
 * by its network address, `hostPage` leads to its own page.
 */
function OtherDevice(props: { hostPage: string | null }) {
  return (
    <Card title="New rooms">
      <p style={{ margin: 0, lineHeight: theme.leading.body }}>
        {props.hostPage
          ? "This is the computer running RaccoonVTT. Make rooms on its own page."
          : "New rooms are made on the computer running RaccoonVTT. Join with the room's link, or its ID and password."}
      </p>
      {props.hostPage ? (
        <a
          href={props.hostPage}
          style={{
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            justifySelf: "start",
            minHeight: theme.touch,
            padding: `0 ${theme.space(3)}px`,
            borderRadius: theme.radius.md,
            fontSize: theme.font.body14,
            fontWeight: theme.weight.strong,
            textDecoration: "none",
            ...buttonLook("secondary"),
          }}
        >
          Open it
        </a>
      ) : null}
    </Card>
  );
}

/**
 * The logo and a name over a page outside a room: Home, a new room's DM
 * link, Join, a DM link's claim, the error pages and Admin. An error page
 * that carries it still reads as this app, where a bare card looked like a
 * server's error page. Each page that zooms (components/Field.tsx Page)
 * takes the size button too. Admin, which does not, leaves it out with
 * `size` false.
 */
export function HomeHeader(props: { title?: string; tagline?: string; actions?: ReactNode; size?: boolean }) {
  const actions =
    props.size === false ? (
      props.actions
    ) : (
      <>
        {props.actions}
        <SizeButton />
      </>
    );
  return (
    <header style={{ display: "flex", alignItems: "center", gap: theme.space(3), flexWrap: "wrap" }}>
      <img src="/icon.svg" alt="" width={48} height={48} />
      {/*
       * With actions, 160 px first, so where they would leave the name less
       * they wrap under it instead of squeezing it onto two lines. It never
       * asks for its own width, or a long name on a phone at 150% would leave
       * the crest alone on a line. The name keeps beside the crest and wraps
       * there, as a long room name on Join must, and a name with no spaces
       * breaks anywhere.
       */}
      <div style={{ flex: actions ? "1 1 160px" : "1 1 0", minWidth: 0 }}>
        <h1 tabIndex={-1} style={{ margin: 0, fontSize: theme.font.display, fontWeight: theme.weight.bold, lineHeight: theme.leading.tight, overflowWrap: "anywhere" }}>{props.title ?? "RaccoonVTT"}</h1>
        {props.tagline ? <p style={{ margin: 0, color: theme.color.textMuted, fontSize: theme.font.body14 }}>{props.tagline}</p> : null}
      </div>
      {/* Wrapped under the name, they keep to that line's right, as the docs bar's buttons do (features/guide/DocsHeader.tsx), and wrap among themselves where they are wider than the page. */}
      {actions ? <div style={{ display: "flex", flex: "0 1 auto", marginLeft: "auto", justifyContent: "flex-end", gap: theme.space(2), flexWrap: "wrap" }}>{actions}</div> : null}
    </header>
  );
}

/**
 * The interface size before joining, for someone who cannot read the page
 * well enough to get into a room, where This device keeps the same setting.
 * The button says the size shown, which on a small screen can be under the
 * one chosen.
 */
function SizeButton() {
  const [open, setOpen] = useState(false);
  const shown = useUiScale();
  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)}>
        {`Interface size ${uiScaleLabel(shown)}`}
      </Button>
      {open ? <SizeDialog onClose={() => setOpen(false)} /> : null}
    </>
  );
}

/** The six sizes of This device (features/device/ThisDevice.tsx), each taking effect at once under the open dialog. */
export function SizeDialog(props: { onClose(): void }) {
  const chosen = useChosenUiScale();
  const shown = useUiScale();
  const noteId = useId();
  // A status inserted with its words is often not announced (VoiceOver on iOS), so they come a frame after it, as in This device.
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setSettled(true));
    return () => cancelAnimationFrame(frame);
  }, []);
  const note = settled ? entryFitNote(chosen, shown) : null;
  return (
    <Dialog
      title="Interface size"
      phone="sheet"
      width="sm"
      onClose={props.onClose}
      footer={
        <Button variant="primary" style={{ flex: "1 1 auto" }} onClick={props.onClose}>
          Done
        </Button>
      }
    >
      <div style={{ display: "grid", gap: theme.space(2) }}>
        <Help>The size of words and buttons on this device, on these pages and in every room. In a room it is in Menu, then This device.</Help>
        <div style={{ display: "grid", gap: note ? theme.space(1) : 0, minWidth: 0 }}>
          {/* The size chosen stays checked where the screen shows a smaller one. */}
          <Segmented<UiScale>
            label="Interface size"
            even
            describedBy={note ? noteId : undefined}
            value={chosen}
            options={UI_SCALES.map((s) => ({ value: s, label: uiScaleLabel(s) }))}
            onChange={setUiScale}
          />
          <div role="status">{note ? <Help id={noteId}>{note}</Help> : null}</div>
        </div>
      </div>
    </Dialog>
  );
}

/**
 * The rooms this device remembers (client/lib/knownRooms.ts), each checked
 * with the server when the page opens: whether this device is still signed
 * in there, and as whom. A deleted room leaves the list.
 */
function YourRooms() {
  const [rooms, setRooms] = useState<KnownRoom[]>(() => readKnownRooms());
  const [standing, setStanding] = useState<Record<string, RoomStanding>>({});

  useEffect(() => {
    let live = true;
    for (const room of rooms) {
      void checkStanding(room.roomId, api).then((s) => {
        if (!live) return;
        if (s.kind === "gone") {
          forgetRoom(room.roomId);
          setRooms((list) => list.filter((r) => r.roomId !== room.roomId));
          return;
        }
        if (s.kind === "in") refreshRoom(room.roomId, { role: s.role, memberName: s.memberName, ...(s.roomName ? { name: s.roomName } : {}) });
        else if (s.kind === "out" && s.roomName) refreshRoom(room.roomId, { name: s.roomName });
        setStanding((all) => ({ ...all, [room.roomId]: s }));
      });
    }
    return () => {
      live = false;
    };
    // Checked once when Home opens. Forgetting a room needs no new check.
  }, []);

  if (rooms.length === 0) return null;
  return (
    <Card title="Your rooms">
      <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: theme.space(2) }}>
        {rooms.map((room) => (
          <KnownRoomRow
            key={room.roomId}
            room={room}
            standing={standing[room.roomId] ?? null}
            onForget={() => {
              forgetRoom(room.roomId);
              // Forgotten here, the room no longer buzzes this device (docs/design/design-v1-turn-alerts.md 4.9).
              if (room.role !== "dm") void forgetTurnAlerts(room.roomId);
              setRooms((list) => list.filter((r) => r.roomId !== room.roomId));
            }}
          />
        ))}
      </ul>
    </Card>
  );
}

/** What a saved room's row says: the room's name and role as the server last said them, else as saved, and how its standing on this device reads. */
export function knownRoomFacts(room: KnownRoom, standing: RoomStanding | null): { name: string; who: string; status: string | null } {
  const s = standing?.kind === "in" ? standing : null;
  const role = s?.role ?? room.role;
  const memberName = s?.memberName ?? room.memberName;
  const name = (s?.roomName || (standing?.kind === "out" ? standing.roomName : null) || room.name).trim() || `Room ${formatRoomId(room.roomId)}`;
  const who = role === "dm" ? (memberName ? `DM, as ${memberName}` : "DM") : memberName ? `as ${memberName}` : "player";
  const status =
    standing === null
      ? "Checking…"
      : standing.kind === "out"
        ? role === "dm"
          ? "Signed out on this device. Use your DM link to come back as DM."
          : "Signed out on this device. Join again with the password or player link."
        : standing.kind === "unknown"
          ? "Could not check just now."
          : null;
  return { name, who, status };
}

/** The question before a saved room leaves this device's list. Cancel and dismissing keep it, and Forget room closes the question and then forgets. */
export function ForgetRoomDialog(props: { name: string; onClose(): void; onForget(): void }) {
  return (
    <Dialog
      title="Forget this room?"
      phone="sheet"
      width="sm"
      onClose={props.onClose}
      footer={
        <>
          <Button onClick={props.onClose} style={{ flex: "1 1 auto" }}>Cancel</Button>
          <Button
            variant="danger"
            armed
            style={{ flex: "1 1 auto" }}
            onClick={() => {
              props.onClose();
              props.onForget();
            }}
          >
            Forget room
          </Button>
        </>
      }
    >
      <p style={{ margin: 0, overflowWrap: "anywhere" }}>
        Forgetting {props.name} only removes it from this device's list. The room itself stays.
      </p>
    </Dialog>
  );
}

export function KnownRoomRow(props: { room: KnownRoom; standing: RoomStanding | null; onForget(): void }) {
  const { room, standing } = props;
  const [forgetting, setForgetting] = useState(false);
  const { name, who, status } = knownRoomFacts(room, standing);
  return (
    <li style={{ display: "flex", alignItems: "stretch", gap: theme.space(2) }}>
      <button
        type="button"
        onClick={() => navigate(roomPath(room.roomId))}
        style={{
          flex: 1,
          minWidth: 0,
          display: "grid",
          gap: theme.space(0.5),
          minHeight: theme.touch + theme.space(3),
          padding: `${theme.space(2)}px ${theme.space(3)}px`,
          borderRadius: theme.radius.md,
          border: `${theme.line.border}px solid ${theme.color.border}`,
          background: theme.color.surfaceRaised,
          color: theme.color.text,
          textAlign: "left",
          font: "inherit",
          cursor: "pointer",
        }}
      >
        <span style={{ fontSize: theme.font.input, fontWeight: theme.weight.strong, overflowWrap: "anywhere" }}>{name}</span>
        <span style={{ fontSize: theme.font.small, color: theme.color.textMuted }}>
          <span style={{ fontFamily: theme.font.mono }}>{formatRoomId(room.roomId)}</span> · {who}
        </span>
        {status ? (
          <span style={{ fontSize: theme.font.small, color: standing?.kind === "out" ? theme.color.warning : theme.color.textMuted }}>{status}</span>
        ) : null}
      </button>
      <Button variant="danger" size="sm" onClick={() => setForgetting(true)} aria-label={`Forget ${name} on this device`} style={{ alignSelf: "center" }}>
        Forget
      </Button>
      {forgetting ? <ForgetRoomDialog name={name} onClose={() => setForgetting(false)} onForget={props.onForget} /> : null}
    </li>
  );
}

/**
 * What "Join a room" does with what was typed or pasted. A whole DM link or
 * invite signs in as DM, as opening it would, and one that was cut off is an
 * error, though its room can be read: joining as a player instead would drop
 * its secret without a word. An invite without its link names no room and is
 * not one of the things this field asks for.
 */
export function joinTarget(input: string): { claim: Parameters<typeof openClaim>[0] } | { join: NonNullable<ReturnType<typeof readJoinInput>> } | { error: string } {
  const claim = parseClaimInput(input);
  if (claim && claim.kind !== "bareInvite") return { claim };
  if (pastedClaim(input)) return { error: "This link looks cut off. Copy the whole DM link or invite." };
  const join = readJoinInput(input);
  return join ? { join } : { error: "Paste the player link, or type a room ID like K7QH-2MXA." };
}

function JoinCard() {
  const [input, setInput] = useState("");
  const [error, setError] = useState<string | null>(null);
  function submit(e: FormEvent) {
    e.preventDefault();
    const target = joinTarget(input);
    if ("error" in target) return setError(target.error);
    if ("claim" in target) return openClaim(target.claim);
    const { roomId, fragment } = target.join;
    // A pasted player link brings its password along without ever putting
    // it in the address bar. This is how a player joins inside an iPhone
    // Home Screen app, which keeps its own sign-in.
    if (fragment) offerLinkPassword(roomId, fragment.password);
    navigate(roomPath(roomId));
  }
  return (
    <Card title="Join a room">
      <form onSubmit={submit} style={{ display: "grid", gap: theme.space(3) }}>
        <Field
          label="Player link or room ID"
          hint="Your DM sends the player link. It opens the room with the password filled in."
          value={input}
          onChange={(e) => {
            setInput(e.target.value);
            setError(null);
          }}
          placeholder="K7QH-2MXA"
          // A player link's password, typed at its end, must keep its case. A room ID reads the same in any.
          autoCapitalize="none"
          autoCorrect="off"
          autoComplete="off"
          spellCheck={false}
          error={error}
        />
        <Button type="submit" variant="primary" block disabled={input.trim() === ""}>
          Join
        </Button>
      </form>
    </Card>
  );
}

export function createErrorMessage(err: unknown): string {
  if (!(err instanceof ApiError)) return "Something went wrong. Try again.";
  // Both causes send this one code: the address's request limit across every API route per minute (server/auth/ratelimit.ts), which unrelated requests can trip before a room is asked for, and the daily room counts. The words name neither and no address.
  if (err.status === 429) return "Too many requests. Try again later.";
  if (err.code === "weak_password") return weakPasswordText(err.detail.reason);
  if (err.code === "turnstile_failed") return "The human check did not pass. Try again.";
  if (err.code === "turnstile_unavailable") return "The human check is not answering. Try again in a minute.";
  return err.message;
}

function CreateCard(props: { onCreated(created: CreatedRoom): void }) {
  const [name, setName] = useState("");
  const [dmName, setDmName] = useState(rememberedName);
  const [password, setPassword] = useState(() => generatePassphrase());
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const turnstile = useTurnstile();
  const tooShort = password.length > 0 && password.length < MIN_PASSWORD;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!name.trim() || !dmName.trim()) {
      setError("Give the room a name, and enter yours.");
      return;
    }
    if (password.length < MIN_PASSWORD) {
      setError(`The player password needs at least ${MIN_PASSWORD} characters.`);
      return;
    }
    if (turnstile.required && !turnstile.token) {
      if (turnstile.failed) turnstile.reset();
      else setError(CHECK_WAIT);
      return;
    }
    setBusy(true);
    try {
      const res = await api.createRoom({
        name: name.trim(),
        playerPassword: password,
        dmName: dmName.trim(),
        ...(turnstile.token ? { turnstileToken: turnstile.token } : {}),
      });
      rememberName(dmName.trim());
      // Remembered before the DM link shows, not when the room is entered. The
      // link is shown only once, and a reload or a phone dropping the tab before
      // "Continue" would leave this device a DM of a room it cannot find.
      rememberRoom({ roomId: res.roomId, name: name.trim(), me: { role: "dm", member: { name: dmName.trim() } } });
      props.onCreated({ roomId: res.roomId, dmLink: res.dmLink, password });
    } catch (err) {
      setError(createErrorMessage(err));
    } finally {
      setBusy(false);
      turnstile.reset();
    }
  }

  return (
    <Card title="Create a room">
      <form onSubmit={submit} style={{ display: "grid", gap: theme.space(3) }}>
        <Field label="Room name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="Tuesday campaign" />
        <Field
          label="Your name"
          value={dmName}
          onChange={(e) => setDmName(e.target.value)}
          maxLength={80}
          autoComplete="nickname"
          hint="You will be the DM."
        />
        <Field
          label="Player password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          maxLength={128}
          autoCapitalize="none"
          autoCorrect="off"
          autoComplete="off"
          spellCheck={false}
          hint="Players type this to join. At least 8 characters. Three words are easy to say out loud."
          error={tooShort ? `At least ${MIN_PASSWORD} characters.` : null}
          wrapTrailing
          trailing={
            <Button onClick={() => setPassword(generatePassphrase())} aria-label="New, suggest another password">
              New
            </Button>
          }
        />
        {turnstile.widget}
        <ErrorText>{besideCheck(error, turnstile)}</ErrorText>
        <Button type="submit" variant="primary" block busy={busy} disabled={!busy && turnstile.pending}>
          {busy ? "Creating…" : "Create room"}
        </Button>
      </form>
    </Card>
  );
}

/**
 * The way back when the DM link is lost, said before it can be. Only the
 * last sentence differs: the desktop app has a window with a button for it
 * (docs/design/design-v1-local-app.md), and a hosted server a command.
 */
export function lostLinkText(local: LocalServerConfig | null): string {
  const lastWay = local ? "Rooms on this computer has New DM link." : "whoever runs this server can make a new link.";
  return `Lost it later? A device still signed in as DM can add another DM device, or make a new DM link, in Menu, then Members. If no DM device is left, ${lastWay}`;
}

/**
 * The DM link is shown once, right after creation (design section 10.1).
 * Only its hash is stored on the server, so losing it means asking the
 * server owner for a new one. The checkbox makes saving it a deliberate step.
 */
export function DmLinkReveal(props: { roomId: string; dmLink: string; password: string }) {
  const origin = useShareOrigin();
  const { local } = useLocalConfig();
  const link = new URL(props.dmLink, origin).href;
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState<CopyResult | "failed" | null>(null);
  const [qrShown, setQrShown] = useState(false);
  const shown = useRef<HTMLElement>(null);
  const canShare = typeof navigator.share === "function";
  // This step takes the form's place, and the field or button that created the room went with it: focus starts at the step's name (D-261222-079).
  useLayoutEffect(() => focusHeadingWhenDrawn(), []);

  async function copy() {
    setCopied(await copyText(link, shown.current));
  }

  return (
    <Page>
      <HomeHeader title="Save your DM link" />
      <p style={{ margin: 0, color: theme.color.textMuted }}>
        This device is signed in as the DM and stays signed in on this browser. The DM link signs in any other device as
        DM, so never share it with players. It shows only this once: keep it somewhere safe, like a password manager.
      </p>
      <Card>
        <code
          ref={shown}
          style={{
            display: "block",
            padding: theme.space(3),
            borderRadius: theme.radius.md,
            background: theme.color.bg,
            fontFamily: theme.font.mono,
            fontSize: theme.font.body14,
            wordBreak: "break-all",
            userSelect: "all",
          }}
        >
          {link}
        </code>
        <div style={{ display: "flex", gap: theme.space(2), flexWrap: "wrap" }}>
          <Button icon="copy" onClick={() => void copy()}>
            {copied === "copied" ? linkCopied("DM") : "Copy DM link"}
          </Button>
          {canShare ? (
            <Button icon="share" onClick={() => void navigator.share({ title: "DM link", url: link }).catch(() => {})}>
              Share DM link
            </Button>
          ) : null}
        </div>
        {copied === "selected" ? <Help>{SELECTED_NOTE}</Help> : null}
        {/* Folded away, so a player at the table scans the player link's code below, never this one. */}
        <details onToggle={(e) => setQrShown(e.currentTarget.open)}>
          {/*
           * A disclosure is not a link, so it takes the text color, not the
           * accent. A flex summary draws no marker of its own, and the
           * chevron turns down while it is open.
           */}
          <summary
            style={{
              display: "flex",
              alignItems: "center",
              gap: theme.space(2),
              minHeight: theme.touch,
              listStyle: "none",
              cursor: "pointer",
              color: theme.color.text,
              fontSize: theme.font.body14,
              fontWeight: theme.weight.strong,
            }}
          >
            <Icon name={qrShown ? "chevronDown" : "chevronRight"} size="sm" />
            Show a QR code for another DM device
          </summary>
          <div style={{ display: "grid", justifyItems: "center", gap: theme.space(2) }}>
            <QrCode value={link} label="QR code of the DM link" />
            <span style={{ fontSize: theme.font.small, color: theme.color.textMuted, textAlign: "center" }}>
              Scan this with another device of yours to make it a DM device too. Never show it to players.
            </span>
          </div>
        </details>
        <Help>{lostLinkText(local)}</Help>
      </Card>
      <Card title="Player link">
        <p style={{ margin: 0, color: theme.color.textMuted }}>
          Send your players this link, or let them scan the code. The password is in the link, so share it only with
          your group.
        </p>
        <PlayerLinkShare roomId={props.roomId} password={props.password} />
      </Card>
      <Checkbox label="I saved my DM link" checked={saved} onChange={setSaved} />
      <Button variant="primary" block disabled={!saved} onClick={() => navigate(roomPath(props.roomId))}>
        Continue to the room
      </Button>
    </Page>
  );
}
