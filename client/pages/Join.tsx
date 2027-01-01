import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { ActionRow, GoRow, Main, Type } from "../components/kinds/index.ts";
import { Card, ErrorText, Page } from "../components/Field.tsx";
import { Loading } from "../components/Loading.tsx";
import { RowDot } from "../components/Row.tsx";
import { usePressGuard } from "../components/rowsInPlace.ts";
import { Swatches } from "../components/Swatches.tsx";
import { Tag } from "../components/Tag.tsx";
import { useTurnstile } from "../components/Turnstile.tsx";
import { api, ApiError, type JoinMode, type JoinPlayer, type JoinStep, type Me, type MyJoinRequest } from "../lib/api.ts";
import { PLAYER_GUIDE_PATH } from "../features/guide/docs.ts";
import { NewHereLine } from "../features/guide/GuideLink.tsx";
import { rememberedName, rememberName } from "../lib/device.ts";
import { readKnownRooms } from "../lib/knownRooms.ts";
import { freeColor, memberSwatches } from "../lib/memberColor.ts";
import type { LinkPassword } from "../lib/playerLink.ts";
import { formatRoomId } from "../lib/roomId.ts";
import { theme } from "../lib/theme.ts";
import { AskToJoin, OutcomeCard } from "./AskToJoin.tsx";
import { completeWithRecovery, hasMember } from "./askToJoin.ts";
import { DmLinkEntry } from "./DmLinkEntry.tsx";
import { HomeHeader } from "./Home.tsx";
import { askView, joinCards, presenceTag, startClosedPoll, tagsStand, watchTags } from "./joinCards.ts";
import {
  CHALLENGE_NOTICE,
  CHALLENGE_UNAVAILABLE,
  holdRetry,
  completeRefusal,
  joinRefusal,
  joinSend,
  LINK_CUT_OFF,
  waitStep,
} from "./joinChallenge.ts";

/** A password and where it came from. */
type Entered = { password: string; fromLink: boolean };

/** How the password step opens. */
type Start = Entered & {
  /** Send at once: a player link was just opened. */
  auto: boolean;
  notice: string | null;
  error: string | null;
};

function linkStart(link: LinkPassword | null): Start {
  const blank = { password: "", fromLink: false, auto: false, notice: null, error: null };
  if (!link) return blank;
  if (link.password === null) return { ...blank, error: LINK_CUT_OFF };
  return { ...blank, password: link.password, fromLink: true, auto: true };
}

/**
 * The player join (design section 10.2), in two steps so the roster is never
 * shown before the password: first the password, then "continue as" one of
 * the players it returns, or a new name and color.
 *
 * A player link fills in the password and sends it on its own, so the player
 * lands on the second step. When the ticket runs out on that step, the
 * password comes back filled in: a player who came by link never saw it.
 */
export function Join(props: {
  roomId: string;
  roomName: string;
  /** How new devices join, from GET /api/rooms/:id (design join-requests 2.1). */
  joinMode: JoinMode;
  /** Reads the room again, after a refusal that shows the mode changed. */
  onRefreshMode(): void;
  link: LinkPassword | null;
  onJoined(me: Me): void;
}) {
  const { roomId, joinMode: mode } = props;
  const [step, setStep] = useState<(JoinStep & { entered: Entered; answeredAt: number }) | null>(null);
  const [start, setStart] = useState(() => linkStart(props.link));
  // A device that was a DM here and lost its grant (signed out, a replaced
  // DM link, DM removed) comes back with the DM link, so that comes first.
  const [wasDm] = useState(() => !props.link && readKnownRooms().some((r) => r.roomId === roomId && r.role === "dm"));
  const dmEntry = wasDm ? (
    <DmLinkEntry
      title="Were you the DM?"
      hint="This device was a DM in this room and is signed out now. Paste your DM link, or an invite from another DM device, to come back as DM."
    />
  ) : (
    <DmLinkEntry folds />
  );

  // A device with a live request goes straight to its waiting card, in any
  // tab or after a reload, so the lookup comes before any card (design 2.2).
  const lookup = useMine(roomId, mode === "ask" || mode === "ask_only");
  // In With the password, or by asking, the ask card replaces the password
  // card only when the player taps Ask to join, or a request is waiting.
  const [tapped, setTapped] = useState(false);
  // Once the player leaves the request's card with Back, it is spent: the ask card that follows starts fresh.
  const [spent, setSpent] = useState(false);
  const linked = start.auto;
  const view = askView({ tapped, found: lookup.kind === "done" && lookup.mine !== null, spent, linked });
  // The DM stopped taking requests while this page waited on one.
  const [closed, setClosed] = useState(false);

  const askCard = (shown: "ask" | "ask_only") => (
    <AskToJoin
      roomId={roomId}
      mode={shown}
      mine={spent || lookup.kind !== "done" ? null : lookup.mine}
      linkOpened={props.link !== null}
      onBack={() => {
        setSpent(true);
        setTapped(false);
      }}
      onJoined={props.onJoined}
      onModeChanged={props.onRefreshMode}
      onClosed={() => {
        setClosed(true);
        props.onRefreshMode();
      }}
    />
  );

  const passwordCard = (
    <PasswordStep roomId={roomId} start={start} onOk={(ok, entered) => setStep({ ...ok, entered, answeredAt: Date.now() })} onModeChanged={props.onRefreshMode} />
  );

  const cards = joinCards({ mode, picking: step !== null, view, looked: lookup.kind === "done", linked });
  useClosedPoll(closed && mode === "password" && cards !== "pick", props.onRefreshMode);
  let body;
  if (cards === "pick" && step) {
    body = (
      <PickPlayer
        roomId={roomId}
        ticket={step.ticket}
        players={step.players}
        answeredAt={step.answeredAt}
        dmColors={step.dmColors}
        onJoined={props.onJoined}
        onModeChanged={() => {
          // The ticket is no way in now: the page shows the new mode's cards.
          setStep(null);
          props.onRefreshMode();
        }}
        onExpired={() => {
          setStart({ ...step.entered, auto: false, notice: "That took a while, so press Next again.", error: null });
          setStep(null);
        }}
      />
    );
  } else if (closed && mode !== "password") {
    // Requests are on again: the card the request ended on stays, in the same place so its focus and a password being typed
    // below it are kept, and now offers Ask again, as a reload would show it.
    body = (
      <>
        <OutcomeCard outcome="closed">
          <ActionRow
            main={
              <Main
                // Under it the password card's Next stays the main way in, as beside No password?'s Ask to join.
                solid={mode !== "ask"}
                onClick={() => {
                  setClosed(false);
                  // The request it ended on is spent, so the ask card starts fresh.
                  setSpent(true);
                  setTapped(true);
                }}
              >
                Ask again
              </Main>
            }
          />
        </OutcomeCard>
        {mode === "ask" ? passwordCard : null}
      </>
    );
  } else if (cards === "loading") {
    body = (
      <Card>
        <Loading text="Loading…" />
      </Card>
    );
  } else if (cards === "ask_only" || cards === "ask") {
    body = askCard(cards);
  } else {
    body = (
      <>
        {mode === "password" && closed ? <OutcomeCard outcome="closed" /> : null}
        {passwordCard}
        {mode === "ask" ? (
          <Card title="No password?">
            <p style={{ margin: 0 }}>Ask the DM to let you in.</p>
            <ActionRow main={<Main solid={false} onClick={() => setTapped(true)}>Ask to join</Main>} />
          </Card>
        ) : null}
      </>
    );
  }

  return (
    <Page>
      <HomeHeader title={props.roomName} tagline={`Room ${formatRoomId(roomId)}`} />
      {wasDm ? dmEntry : null}
      {body}
      {wasDm ? null : dmEntry}
      {/* On every step, the wait for the DM's answer among them, and in a new tab, so a name typed here stays. */}
      <NewHereLine href={PLAYER_GUIDE_PATH}>Player guide</NewHereLine>
    </Page>
  );
}

/**
 * Nothing tells a join page that the DM turned requests back on, so while
 * it says "Requests are off" over the password card it reads the room
 * again whenever it comes back into view and every 15 s it is shown, and
 * Ask again comes without a reload (design join-requests 2.2).
 */
function useClosedPoll(on: boolean, refresh: () => void): void {
  const latest = useRef(refresh);
  latest.current = refresh;
  useEffect(() => {
    if (!on) return;
    return startClosedPoll(() => latest.current(), { page: document, win: window });
  }, [on]);
}

type Lookup = { kind: "idle" } | { kind: "loading" } | { kind: "done"; mine: MyJoinRequest | null };

/**
 * This device's own request in the room, read once when the room takes
 * requests. A device with none, or whose lookup fails, simply sees the ask
 * card: asking again is safe, since one request per device replaces itself.
 */
function useMine(roomId: string, wanted: boolean): Lookup {
  const [lookup, setLookup] = useState<Lookup>({ kind: "idle" });
  const asked = lookup.kind !== "idle";
  useEffect(() => {
    if (!wanted || asked) return;
    let live = true;
    setLookup({ kind: "loading" });
    api.getMyJoinRequest(roomId).then(
      (mine) => live && setLookup({ kind: "done", mine }),
      () => live && setLookup({ kind: "done", mine: null }),
    );
    return () => {
      live = false;
    };
  }, [roomId, wanted]);
  return lookup;
}

function PasswordStep(props: {
  roomId: string;
  start: Start;
  onOk(step: JoinStep, entered: Entered): void;
  onModeChanged(): void;
}) {
  const [password, setPassword] = useState(props.start.password);
  // Until the player edits the field, a refusal is about the link, not their typing.
  const [fromLink, setFromLink] = useState(props.start.fromLink);
  const [error, setError] = useState<string | null>(props.start.error);
  const [busy, setBusy] = useState(false);
  // Set once the server asks for the check (joinChallenge.ts). It stays set:
  // the room keeps asking for as long as the wrong passwords keep coming.
  const [challenged, setChallenged] = useState(false);
  // Next was pressed while the check had no token yet, so the password goes
  // out as soon as one arrives.
  const [waiting, setWaiting] = useState(false);
  const turnstile = useTurnstile();

  async function send(turnstileToken: string | undefined) {
    setBusy(true);
    setError(null);
    try {
      props.onOk(await api.join(props.roomId, password, turnstileToken), { password, fromLink });
    } catch (err) {
      const refusal = joinRefusal(err, fromLink ? password : null);
      if (refusal.challenged) setChallenged(true);
      if (refusal.modeChanged) props.onModeChanged();
      setWaiting(refusal.resend);
      setError(refusal.error);
      // A link's old password is no use for typing the new one over.
      if (refusal.wrongPassword && fromLink) {
        setPassword("");
        setFromLink(false);
      }
    } finally {
      setBusy(false);
      // A token works once, so every answer gets a fresh check.
      if (turnstileToken) turnstile.reset();
    }
  }

  function next() {
    const action = joinSend(challenged, turnstile);
    setWaiting(false);
    if (action.kind === "send") void send(action.turnstileToken);
    else if (action.kind === "wait" || action.kind === "retry") {
      if (action.kind === "retry") turnstile.reset();
      setError(null);
      setWaiting(true);
    } else setError(CHALLENGE_UNAVAILABLE);
  }

  // The check usually solves itself within a second or two, so the player
  // does not have to press Next a second time. It also settles a wait that
  // can never end: when the site key could not be read, no check appears,
  // and the player is told to reload instead of watching "Waiting".
  useEffect(() => {
    if (!(waiting && !busy)) return;
    const step = waitStep(challenged, turnstile);
    if (step === "act") next();
    else if (step === "stop") setWaiting(false);
  }, [waiting, busy, challenged, turnstile.token, turnstile.pending, turnstile.required, turnstile.failed]);

  // A player link sends its password once, as if Next were pressed. The ref
  // holds across React's development double mount, so it is never sent
  // twice. When the room asks for the check, the answer brings it up and
  // the wait above sends again once it is solved.
  const autoSent = useRef(false);
  useEffect(() => {
    if (!props.start.auto || autoSent.current) return;
    autoSent.current = true;
    next();
  }, []);

  function submit(e: FormEvent) {
    e.preventDefault();
    // Next stays enabled while busy, so Enter in the field must not send twice.
    if (busy) return;
    next();
  }

  return (
    <Card title="Join the game">
      <form onSubmit={submit} style={{ display: "grid", gap: theme.space(3) }}>
        {props.start.notice ? <p style={{ margin: 0, color: theme.color.textMuted }}>{props.start.notice}</p> : null}
        <Type
          label="Player password"
          value={password}
          onChange={(e) => {
            setPassword(e.target.value);
            setFromLink(false);
          }}
          autoCapitalize="none"
          autoCorrect="off"
          autoComplete="off"
          spellCheck={false}
          hint={fromLink ? "From your join link." : "Your DM has it."}
          error={error}
          // Not while a link's password is on its way, so a phone does not open its keyboard for nothing.
          autoFocus={!props.start.auto}
        />
        {challenged ? (
          <>
            <p style={{ margin: 0 }}>{CHALLENGE_NOTICE}</p>
            {turnstile.widget}
          </>
        ) : null}
        {/* Not disabled while waiting: a check that errors out must not leave the player stuck. */}
        <ActionRow
          main={
            <Main submit busy={busy} busyWords="Checking" disabled={password === ""}>
              {waiting ? "Checking you're human" : "Next"}
            </Main>
          }
        />
      </form>
    </Card>
  );
}

/** Whether the players' Online and Offline tags still show (joinCards.ts watchTags). Once gone they stay gone, until a password's next answer brings a new list. */
function useTagsStand(answeredAt: number): boolean {
  const [stand, setStand] = useState(() => tagsStand(answeredAt, Date.now()));
  useEffect(() => watchTags(answeredAt, () => setStand(false), { page: document, win: window }), [answeredAt]);
  return stand;
}

function settling(err: unknown): boolean {
  return err instanceof ApiError && (err.code === "busy" || err.code === "already_in");
}

/**
 * One player to continue as, with whether they were online when the
 * password was accepted, so nobody takes over a player in use without
 * knowing it. It asks for nothing more: two devices may play one player.
 * The names stand alone, so a player finds their own at a glance, and a
 * screen reader hears what a press does.
 */
export function ContinueAs(props: { player: JoinPlayer; tagStands: boolean; busy: boolean; onPick(): void }) {
  const { player, tagStands } = props;
  const tag = presenceTag(player.online);
  return (
    <GoRow
      line
      leading={<RowDot color={player.color} size={14} />}
      // The tag's word follows the name after a comma, so a screen reader pauses between the two.
      label={`Continue as ${player.name}${tag && tagStands ? `, ${tag.word}` : ""}`}
      // A tag past its time keeps its room, so no name moves or wraps anew under a finger.
      value={
        tag ? (
          <span style={{ display: "flex", visibility: tagStands ? undefined : "hidden" }}>
            <Tag tone={tag.tone}>{tag.word}</Tag>
          </span>
        ) : undefined
      }
      busy={props.busy}
      busyWords="Joining"
      onClick={props.onPick}
    >
      {player.name}
    </GoRow>
  );
}

function PickPlayer(props: {
  roomId: string;
  ticket: string;
  players: JoinStep["players"];
  /** When the password's answer came, which says how old its Online and Offline tags are. */
  answeredAt: number;
  dmColors: readonly string[];
  onJoined(me: Me): void;
  onExpired(): void;
  onModeChanged(): void;
}) {
  const [name, setName] = useState(rememberedName);
  // A color nobody uses yet, so each player draws in their own (lib/memberColor.ts).
  const [color, setColor] = useState<string>(() => freeColor(props.players.map((p) => p.color), props.dmColors));
  const [error, setError] = useState<string | null>(null);
  /** Who the server is asked to let in: a player's id, or "new". */
  const [joining, setJoining] = useState<string | null>(null);
  /** Who the error is about, so it stands by what was pressed. */
  const [failed, setFailed] = useState<string | null>(null);
  /**
   * The last real answer was a full room, so the next one is a second look at it and says so (joinChallenge.ts ROOM_STILL_FULL).
   * A dropped connection is no answer, so it leaves this as it was, as the claim page's Try again does.
   */
  const wasFull = useRef(false);
  /** Players removed from the roster while this list was open. */
  const [gone, setGone] = useState<readonly string[]>([]);
  const players = props.players.filter((p) => !gone.includes(p.id));
  const stand = useTagsStand(props.answeredAt);
  const swatches = memberSwatches({ players, dmColors: props.dmColors });
  const colorLabel = useId();
  // The list comes up where Next was, once the server has answered, and a removed player's row takes the next one up with it. A tap on Next again, by somebody who waited, would join as somebody else.
  const [up, setUp] = useState(false);
  useEffect(() => setUp(true), []);
  const guard = usePressGuard([`${up}`, ...players.map((p) => p.id)]);

  /*
   * The password step's form unmounts with its Next button, and focus fell
   * to the page, so a screen reader heard nothing of this step. It starts
   * at the list of players to continue as, or at the name when there is
   * none to pick.
   */
  const pickRef = useRef<HTMLHeadingElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    (pickRef.current ?? nameRef.current)?.focus();
  }, []);

  async function complete(input: { memberId: string } | { name: string; color: string }, remembered: string) {
    // Nothing here looks off while one is let in, so a press on another waits for the answer.
    if (joining !== null) return;
    const who = "memberId" in input ? input.memberId : "new";
    setJoining(who);
    const startedAt = Date.now();
    const again = wasFull.current;
    // A retry at a full room keeps its line under the checking button. Clearing it moved the button up and back down a moment later.
    if (!again) setError(null);
    try {
      // The server may still be settling this join (busy, or another tab finished it first), so a refusal of that kind asks where the device stands before it gives up.
      const me = await completeWithRecovery({
        complete: () => api.completeJoin(props.roomId, { ticket: props.ticket, ...input }),
        getMe: () => api.getMe(props.roomId).then((m) => (hasMember(m) ? m : null), () => null),
        sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
        recoverable: settling,
      });
      rememberName(remembered);
      props.onJoined(me);
    } catch (err) {
      // The DM removed that player from the roster as this device picked it.
      // The rest of the list still stands, so the player stays on this step.
      if (err instanceof ApiError && err.code === "member_removed") {
        wasFull.current = false;
        if ("memberId" in input) setGone((g) => [...g, input.memberId]);
        setFailed(who);
        setError("That member was just removed from the room. Join as someone new.");
        return;
      }
      if (settling(err)) {
        wasFull.current = false;
        setFailed(who);
        setError("Something went wrong. Try again.");
        return;
      }
      // Only by asking was switched on while this page was open: nothing here lets anyone in now.
      if (err instanceof ApiError && err.code === "asks_only") {
        wasFull.current = false;
        props.onModeChanged();
        return;
      }
      const refusal = completeRefusal(err, again);
      if (refusal.expired) props.onExpired();
      else {
        const full = err instanceof ApiError && err.code === "room_full";
        if (full || !(err instanceof ApiError && err.code === "network")) wasFull.current = full;
        // The checking button must outlast a fast answer, or the same line looks like it never ran.
        await holdRetry(startedAt, again && full);
        setFailed(who);
        setError(refusal.error);
      }
    } finally {
      setJoining(null);
    }
  }

  function submitNew(e: FormEvent) {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    void complete({ name: trimmed, color }, trimmed);
  }

  // With its list gone, what it says stands over Join.
  const errorInList = failed !== "new" && players.length > 0;

  return (
    <>
      {players.length > 0 ? (
        <Card title="Who are you?" titleRef={pickRef} about="Played here before? Pick your name.">
          <div {...guard} style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)" }}>
            {players.map((p, i) => (
              <div key={p.id} style={{ minWidth: 0, paddingBlock: theme.space(0.5), borderTop: i > 0 ? `${theme.line.border}px solid ${theme.color.border}` : undefined }}>
                <ContinueAs player={p} tagStands={stand} busy={joining === p.id} onPick={() => void complete({ memberId: p.id }, p.name)} />
              </div>
            ))}
          </div>
          {errorInList ? <ErrorText>{error}</ErrorText> : null}
        </Card>
      ) : null}
      <Card title={players.length > 0 ? "Or join as someone new" : "Join as a new player"}>
        <form onSubmit={submitNew} style={{ display: "grid", gap: theme.space(3) }}>
          <Type ref={nameRef} label="Your name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} autoComplete="nickname" />
          <div style={{ display: "grid", gap: theme.space(1) }}>
            <span id={colorLabel} style={{ fontSize: theme.font.body14, fontWeight: theme.weight.strong }}>
              Your color
            </span>
            {/* A color in use keeps its full color and a badge, and stays pickable: two players may share one. */}
            <Swatches spread labelledBy={colorLabel} value={color} options={swatches} onChange={setColor} />
          </div>
          {errorInList ? null : <ErrorText>{error}</ErrorText>}
          <ActionRow
            main={
              <Main submit busy={joining === "new"} busyWords="Joining" disabled={name.trim() === ""}>
                Join
              </Main>
            }
          />
        </form>
      </Card>
    </>
  );
}
