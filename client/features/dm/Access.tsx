import { useCallback, useEffect, useRef, useState } from "react";
import { personName } from "#shared/logText.ts";
import { generatePassphrase } from "#shared/passphrase.ts";
import { ErrorText } from "../../components/Field.tsx";
import { useFoldMark } from "../../components/foldMark.ts";
import { KeptFold } from "../../components/KeptFold.tsx";
import { aboutOf, Act, ActionRow, Acts, FillIn, Leave, Line, Main, Part, Remove, RemoveStep, Together, Type } from "../../components/kinds/index.ts";
import { Loading, useDelayed } from "../../components/Loading.tsx";
import { Notice } from "../../components/Notice.tsx";
import { Help } from "../../components/Panel.tsx";
import { QrCode } from "../../components/QrCode.tsx";
import { useQuestionUnder } from "../../components/questionUnder.ts";
import { LeaveStep, useLeaveAsk } from "../../components/useLeaveAsk.tsx";
import { lineAbove } from "../../components/Row.tsx";
import { StandIn } from "../../components/StandIn.tsx";
import { Tag } from "../../components/Tag.tsx";
import { useAsked } from "../../components/useArmed.ts";
import { api, ApiError, type DmDevice, type DmInviteState } from "../../lib/api.ts";
import { membersFoldsSlot, useFolds } from "../../lib/folds.ts";
import { forgetRoom, setHomeNotice } from "../../lib/knownRooms.ts";
import { navigate } from "../../lib/navigation.ts";
import { useChangedSince, useUnsavedInput } from "../../lib/sheetSwipe.ts";
import { useShareOrigin } from "../../lib/shareOrigin.ts";
import { theme } from "../../lib/theme.ts";
import { useRoomView } from "../../state/view.ts";
import { seatStops } from "../tokens/formStops.ts";
import { ConfirmAction, SecretLink } from "./controls.tsx";
import { ASK_ONLY_LINK_NOTE, useJoinMode } from "./JoinRequests.tsx";
import { forgetDmLink, lookForDmLink, readDmDevices, replaceDmLink, signOutUnlessDmLink, useDmLinkElsewhere, useDmLinkInDoubt, useNewDmLink, useUnsavedDmLink } from "./newDmLink.ts";
import { absoluteLink, deviceSeenText, inviteCountdown, inviteUsed, passwordProblem, signOutNames, weakPasswordText } from "./invite.ts";
import { PlayerLinkShare } from "./PlayerLinkShare.tsx";
import { devicesSummary } from "./summaries.ts";
import { createPlayerLinkLoader, type LinkState } from "./playerLinkLoader.ts";

/**
 * The DM's access tools (design 10.2 and 10.8). Each runs over HTTP, not as
 * an op, because each reaches outside the room state: grants, sessions,
 * invites and the DM key. The server does every check again. These
 * components only make each action deliberate and say what it will do.
 */

function errorText(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.code === "weak_password") return weakPasswordText(err.detail.reason);
    if (err.code === "dm_only" || err.code === "no_access") return "Only a DM device can do that. This device may have been signed out.";
    if (err.code === "too_many_invites") return "There are already 20 unused invites. Wait for some to expire.";
    if (err.code === "name_mismatch") return "That is not the room's name. Type it exactly as shown.";
    if (err.code === "cannot_kick_self" || err.code === "cannot_remove_self") return "You cannot do that to yourself.";
    return err.message;
  }
  return "Something went wrong. Try again.";
}

type MemberDeed = "kick" | "dm" | "remove";

/**
 * Kick, remove from the roster, and remove DM for one roster row, shown
 * while the row's Manage is open (docs/design/design-v1-layout-hierarchy.md M7).
 * It stays mounted while closed, so an answer that comes after Manage
 * closes still says what happened. `id` names the buttons' group for
 * Manage's `aria-controls`.
 */
export function MemberActions(props: { memberId: string; name: string; kind: "dm" | "player"; open: boolean; id: string }) {
  const roomId = useRoomView((s) => s.roomId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  // "Quinn was signed out" is stale once Quinn is back, and old news after a minute either way.
  const online = useRoomView((s) => s.online.includes(props.memberId));
  useEffect(() => {
    if (online) setDone(null);
  }, [online]);
  useEffect(() => {
    if (!done) return;
    const timer = setTimeout(() => setDone(null), 60_000);
    return () => clearTimeout(timer);
  }, [done]);
  // Another DM may take the DM role away meanwhile, and Remove DM then goes with its question.
  const [asking, setAsking] = useAsked<MemberDeed>((deed) => (deed === "dm" && props.kind !== "dm" ? null : aboutOf(props.memberId, deed)));
  const question = useQuestionUnder(asking);
  useEffect(() => {
    if (!props.open) setAsking(null);
  }, [props.open]);
  const box = useRef<HTMLDivElement>(null);
  // A phone sheet is at most 60% of the screen, and under a lower row the actions would open out of sight.
  // Braces, since Chrome's scrollIntoView now returns a promise, which React would take for a cleanup.
  useEffect(() => {
    if (props.open) void box.current?.scrollIntoView({ block: "nearest" });
  }, [props.open]);
  const run = async (action: () => Promise<void>, message: string) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      setDone(message);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  if (!props.open && !done && !error) return null;
  const { name } = props;
  const deeds: Record<MemberDeed, { words: string; sign: "bin" | "door"; busyWords: string; lost: string; go(): Promise<void>; done: string }> = {
    kick: {
      words: "Kick",
      sign: "door",
      busyWords: "Signing out",
      lost: `Sign ${name} out on every device? They stay in this list and can rejoin with the player password. To keep them out, change the password too.`,
      go: () => api.kick(roomId, props.memberId),
      done: `${name} was signed out.`,
    },
    dm: {
      words: "Remove DM",
      sign: "bin",
      busyWords: "Removing DM",
      lost: `${name} loses DM on every device and becomes a player. Their sockets close now. They can rejoin as a player with the password.`,
      go: () => api.removeDm(roomId, props.memberId),
      done: `${name} is no longer a DM.`,
    },
    remove: {
      words: "Remove",
      sign: "bin",
      busyWords: "Removing",
      lost: `Sign ${name} out on every device and take them off this list? Their drawings and areas are deleted, and their tokens and characters lose them as an owner. This cannot be undone. With the player password they can only join again as someone new.`,
      go: () => api.removeMember(roomId, props.memberId),
      done: `${name} was removed.`,
    },
  };
  const opener = (id: MemberDeed) => (
    <Remove key={id} asks="step" sign={deeds[id].sign} aria-expanded={asking === id} disabled={busy && asking !== id} onRemove={() => (asking === id ? question.again() : setAsking(id))}>
      {deeds[id].words}
    </Remove>
  );
  const asked = asking ? deeds[asking] : null;
  return (
    <div ref={box} style={{ display: "grid", gap: theme.space(2), paddingBottom: theme.space(2) }}>
      {props.open ? (
        <div id={props.id} role="group" aria-label={`Manage ${name}`} {...question.around}>
          <Together>
            {/* All of them take something away, so they stand together at the right end, as every such one does. */}
            <ActionRow
              away={
                <Acts>
                  {opener("kick")}
                  {props.kind === "dm" ? opener("dm") : null}
                  {opener("remove")}
                </Acts>
              }
            />
            {asked ? (
              <div ref={question.step} key={asking}>
                <RemoveStep
                  about={aboutOf(props.memberId, asking)}
                  sign={asked.sign}
                  lost={asked.lost}
                  busy={busy}
                  busyWords={asked.busyWords}
                  onLeave={() => setAsking(null)}
                  onRemove={async () => {
                    await run(asked.go, asked.done);
                    setAsking(null);
                  }}
                >
                  {asked.words}
                </RemoveStep>
              </div>
            ) : null}
          </Together>
        </div>
      ) : null}
      {done ? <Notice role="status">{done}</Notice> : null}
      <ErrorText>{error}</ErrorText>
    </div>
  );
}

/**
 * The player link and its QR code, at any time (design 10.2, decided in
 * section 17). It is fetched only when the DM asks, and hides again, so
 * the link that lets anyone in is not on a screen the table can see unless
 * the DM means to show it.
 *
 * Its button is plain on the Members page and in the DM panel alike, since
 * neither is there for the link alone. It folds on both
 * (docs/design/design-v1-panel-groups.md 6.2) and stays mounted while folded,
 * so a link on screen is hidden with it, not fetched again. `search` holds
 * its anchors there: its line's, and the button's in the DM panel, where
 * the search goes for it. Shut, its line says when a link is on its way and
 * when there is none to show, never that one is on screen.
 */
export function PlayerLinkSection(props: { fold: { open: boolean; onToggle(): void }; search: { line: string; show?: string } }) {
  const roomId = useRoomView((s) => s.roomId);
  const accessVersion = useRoomView((s) => s.accessVersion);
  const askOnly = useJoinMode() === "ask_only";
  const [state, setState] = useState<LinkState>({ kind: "hidden" });
  const [loader] = useState(() =>
    createPlayerLinkLoader({ fetch: async () => (await api.getPlayerLink(roomId)).playerLink, describe: errorText, onChange: setState }),
  );

  // Another DM device may have changed the password, so a link on screen or on its way is fetched again rather than left to fail.
  const openedAt = useRef(accessVersion);
  useEffect(() => {
    if (accessVersion !== openedAt.current) loader.accessChanged();
  }, [accessVersion, loader]);

  return (
    <KeptFold title="Player link" {...props.fold} search={props.search.line} waits={LINK_WAITS[state.kind] ?? null}>
      <Help>
        Players join with this link or its QR code, without typing anything. It carries the player password, so share
        it only with your group.
      </Help>
      {state.kind === "shown" ? (
        <>
          <StandIn search={props.search.show}>
            <PlayerLinkShare roomId={roomId} password={state.password} />
          </StandIn>
          <Line>
            <Leave folds onClick={() => loader.hide()}>Hide the player link</Leave>
          </Line>
        </>
      ) : state.kind === "none" ? (
        <StandIn search={props.search.show}>
          <Notice role="status">
            This room's password was set before the server kept a copy it can show, or the server's key changed since.
            Change the player password once (Menu, then Members), and the player link can be shown here from then on.
          </Notice>
        </StandIn>
      ) : (
        <Line>
          <Act search={props.search.show} busy={state.kind === "loading"} busyWords="Loading" onClick={() => void loader.show()}>
            Show the player link
          </Act>
        </Line>
      )}
      {askOnly ? <Help>{ASK_ONLY_LINK_NOTE}</Help> : null}
      {state.kind === "error" ? <ErrorText>{state.message}</ErrorText> : null}
    </KeptFold>
  );
}

/** What the player link's shut line says while its button waits, or can bring no link. */
const LINK_WAITS: Partial<Record<LinkState["kind"], string>> = { loading: "Loading the link", none: "No link until the password changes" };

export function PlayerPassword() {
  const roomId = useRoomView((s) => s.roomId);
  const fold = useFolds(membersFoldsSlot);
  const [password, setPassword] = useState(() => generatePassphrase());
  // What stands in the field with nothing typed: a suggestion, or the password a change just set.
  const [given, setGiven] = useState(password);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [changed, setChanged] = useState<string | null>(null);
  // Only Change sends it, so a sheet's swipe springs back once a password is typed over the suggestion, and every other way out asks. A new suggestion, or a change that went through, is the new start (docs/design/design-v1-sheet-swipe.md 4.5).
  const { changed: typed, restart } = useChangedSince(password);
  const leaving = useLeaveAsk({
    unsaved: typed && !busy,
    about: password,
    of: "the new player password",
    stops: seatStops,
    // The fold is drawn here, so it is not around this form (foldMark.ts useFoldsAround).
    opens: () => {
      const { open, onToggle } = fold("password");
      if (!open) onToggle();
    },
    leave: () => {
      setPassword(given);
      setError(null);
    },
  });
  const problem = password.length > 0 ? passwordProblem(password) : "Enter a password.";
  const waits = busy ? "Changing the password" : password !== given ? "Typed password not in use" : changed ? "Changed. The new player link is here." : null;
  return (
    <>
      {/* Remounted after a change, so a link shown before it is not left on screen. */}
      <PlayerLinkSection key={changed ?? ""} fold={fold("link")} search={{ line: "menu.members.player-link" }} />
      <KeptFold title="Player password" {...fold("password")} search="menu.members.password" waits={waits}>
        <Help>
          Players join with this password, or with a player link that carries it. Changing it signs every player and
          table display out at once and stops old player links, so use it to keep a kicked player out. DM devices stay
          signed in.
        </Help>
        <Type
          label="New player password"
          search="menu.members.password.new"
          value={password}
          maxLength={128}
          autoCapitalize="none"
          autoCorrect="off"
          autoComplete="off"
          spellCheck={false}
          error={password.length > 0 ? problem : null}
          hint="At least 8 characters. Three words are easy to say out loud."
          onChange={(e) => {
            setPassword(e.target.value);
            setError(null);
          }}
          trailing={
            <FillIn
              aria-label="New, suggest another password"
              onClick={() => {
                const next = generatePassphrase();
                setPassword(next);
                setGiven(next);
                restart(next);
              }}
            >
              New
            </FillIn>
          }
        />
        <ConfirmAction
          about={password}
          label="Change the password"
          sign="key"
          search="menu.members.password.change"
          searchOff="menu.members.password.new"
          busy={busy}
          busyWords="Changing the password"
          disabled={problem !== null}
          warning="Every player is signed out now and must join again with the new password or link. Table displays are signed out too and need a new code. Are you sure?"
          onConfirm={async () => {
            setBusy(true);
            setError(null);
            try {
              await api.changePassword(roomId, password);
              setChanged(password);
              setGiven(password);
              restart(password);
            } catch (err) {
              setError(errorText(err));
            } finally {
              setBusy(false);
            }
          }}
        />
        <LeaveStep leave={leaving} />
        {changed ? (
          <>
            <Notice role="status">The player password changed. Old player links stop working now. Send your players this new link.</Notice>
            <PlayerLinkShare roomId={roomId} password={changed} />
          </>
        ) : null}
        <ErrorText>{error}</ErrorText>
      </KeptFold>
    </>
  );
}

/** Ticks once a second while an invite is on screen and still valid, then stops. */
function useCountdown(expiresAt: string) {
  const [now, setNow] = useState(() => Date.now());
  const countdown = inviteCountdown(expiresAt, now);
  useEffect(() => {
    if (countdown.expired) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.min(1000, countdown.msLeft));
    return () => clearTimeout(timer);
  }, [countdown.expired, countdown.msLeft]);
  return countdown;
}

function InviteCard(props: { link: string; expiresAt: string; used: boolean; minting: boolean; onDone(): void; onAnother(): void }) {
  const countdown = useCountdown(props.expiresAt);
  const origin = useShareOrigin();
  const url = absoluteLink(props.link, origin);
  useFoldMark(props.used ? "Invite used" : countdown.expired ? "Invite expired" : "Invite waiting");
  return (
    <div style={{ padding: theme.space(3), borderRadius: theme.radius.md, border: `${theme.line.border}px solid ${theme.color.border}`, background: theme.color.bg, minWidth: 0 }}>
      {props.used ? (
        <Part>
          <Notice role="status">This invite was used: the new device is a DM device now, in the list above.</Notice>
          <ActionRow
            act={
              <Act busy={props.minting} busyWords="Making an invite" onClick={props.onAnother}>
                Another invite
              </Act>
            }
            leave={<Leave onClick={props.onDone}>Done</Leave>}
          />
        </Part>
      ) : countdown.expired ? (
        <Part>
          <Notice role="status">This invite expired. Make a new one.</Notice>
          <ActionRow
            main={
              <Main busy={props.minting} busyWords="Making an invite" onClick={props.onAnother}>
                New invite
              </Main>
            }
            leave={<Leave onClick={props.onDone}>Done</Leave>}
          />
        </Part>
      ) : (
        <Part>
          <div style={{ display: "grid", justifyItems: "center", gap: theme.space(2) }}>
            <QrCode value={url} label="QR code of the DM device invite" />
            <strong aria-live="polite" style={{ fontVariantNumeric: "tabular-nums" }}>
              {countdown.text}
            </strong>
          </div>
          <Help>
            Scan this with the new device's camera, or send it the link. It works once, within 10 minutes, and makes that
            device a DM device. In an iPhone Home Screen app, paste the link into DM sign-in on the Home page.
          </Help>
          <SecretLink value={url} label="DM device invite" noun="invite" />
          <Line>
            <Leave onClick={props.onDone}>Done</Leave>
          </Line>
        </Part>
      )}
    </div>
  );
}

/** The places in the room search of two buttons that give way to what they made. */
const ADD_DEVICE = { search: "menu.members.dm-devices.add" };
const REPLACE_LINK = { search: "menu.members.dm-link.replace" };

export function DmDevices() {
  const roomId = useRoomView((s) => s.roomId);
  const members = useRoomView((s) => s.view?.members);
  const online = useRoomView((s) => s.online);
  const accessVersion = useRoomView((s) => s.accessVersion);
  const [devices, setDevices] = useState<DmDevice[] | null>(null);
  const [invites, setInvites] = useState<DmInviteState[] | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  /**
   * What was pressed and is not done: "mint", "replace" or the session of a
   * device to sign out. Each question shows its own, and the same one twice
   * counts once, so a double tap never makes two invites. The server gets
   * them one after another, so an invite asked for before the link is
   * replaced never shows up after it, when it no longer works.
   */
  const [working, setWorking] = useState<ReadonlySet<string>>(new Set());
  const asked = useRef(new Set<string>());
  const last = useRef<Promise<void>>(Promise.resolve());
  /** Why a press came to nothing, said where it was made. It stays through the loads that another device's changes start, until the next press. */
  const [refused, setRefused] = useState<{ what: string; why: string } | null>(null);
  const fold = useFolds(membersFoldsSlot);
  const [refreshing, setRefreshing] = useState(false);
  const [invite, setInvite] = useState<{ link: string; expiresAt: string } | null>(null);
  // The path, joined to the share origin on each render, so a new network address reaches a link already shown.
  const replacement = useNewDmLink(roomId);
  const unsavedLink = useUnsavedDmLink(roomId);
  const linkElsewhere = useDmLinkElsewhere(roomId);
  const keepsSignedIn = unsavedLink ? "Off until the new DM link is saved." : linkElsewhere ? "Off until the new DM link in another tab of this browser is saved." : null;
  const replacing = replacement?.at === "asked";
  const shareOrigin = useShareOrigin();
  const inDoubt = useDmLinkInDoubt(roomId);
  const unconfirmed = useDelayed(inDoubt);
  const newLink = replacement?.at === "made" ? absoluteLink(replacement.path, shareOrigin) : null;

  // The error stays until a load succeeds, so a reload that fails while offline does not make it flicker.
  const load = useCallback(async () => {
    void lookForDmLink(roomId);
    try {
      const res = await readDmDevices(roomId);
      setDevices(res.devices);
      setInvites(res.invites);
      setError(null);
    } catch (err) {
      setError(errorText(err));
    }
  }, [roomId]);
  const refresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    setRefused(null);
    try {
      await load();
    } finally {
      setRefreshing(false);
    }
  };
  // Asks again whenever someone comes or goes, and when the server's
  // `access` signal says a DM device was added or signed out, which is also
  // how a waiting invite's card learns it was used. It never polls (features
  // section 2). A doubt about the new link that ends tells that the list can
  // be read again.
  useEffect(() => {
    void load();
  }, [load, online, accessVersion, inDoubt]);
  const used = invite !== null && inviteUsed(invites, invite.expiresAt);

  const act = (what: string, fn: () => Promise<void>): Promise<void> => {
    if (asked.current.has(what)) return last.current;
    if (asked.current.size === 0) setRefused(null);
    const mark = () => setWorking(new Set(asked.current));
    asked.current.add(what);
    mark();
    last.current = last.current.then(async () => {
      try {
        await fn();
      } catch (err) {
        setRefused({ what, why: errorText(err) });
      } finally {
        asked.current.delete(what);
        mark();
      }
    });
    return last.current;
  };
  /** Goes after what was pressed before it, as they do after it. Its answer is the tab's to keep (newDmLink.ts), since this panel may be shut by then. */
  const replace = async () => {
    setRefused(null);
    const before = last.current;
    const made = replaceDmLink(roomId, () => before.then(() => api.replaceDmLink(roomId)).then((res) => ({ path: res.dmLink, revision: res.revision })), errorText);
    last.current = made.then(() => undefined);
    if (!(await made)) return;
    setInvite(null);
    await load();
  };
  const mint = () =>
    act("mint", async () => {
      const res = await api.mintInvite(roomId);
      setInvite({ link: res.link, expiresAt: res.expiresAt });
    });

  const ownerName = (id: string) => (members?.[id] ? personName(members, id) : undefined);
  const signOut = signOutNames(devices ?? [], ownerName);

  return (
    <>
      <KeptFold title="DM devices" {...fold("devices")} search="menu.members.dm-devices" value={devicesSummary(devices)}>
        <Help>Every device signed in as a DM in this room, and every table display. Sign out any you do not recognize.</Help>
        {devices === null && !error ? <Loading text="Loading the devices…" /> : null}
        {devices?.length === 0 ? <Help>No DM devices.</Help> : null}
        {devices && devices.length > 0 ? (
          <ul aria-label="DM devices" style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gridTemplateColumns: "minmax(0, 1fr)" }}>
            {devices.map((d, i) => (
              <li key={d.sessionId} style={{ minWidth: 0, paddingBlock: theme.space(2), ...lineAbove(i === 0) }}>
                <ConfirmAction
                  about={d.sessionId}
                  label="Sign out"
                  name={signOut[i]}
                  sign="door"
                  busy={working.has(d.sessionId)}
                  busyWords="Signing out"
                  why={d.current && keepsSignedIn ? `${keepsSignedIn} Signing this device out would lose it.` : undefined}
                  warning={
                    d.display
                      ? "Sign this table display out? It stops showing the room now. A new code from the Table display section sets it up again."
                      : d.current
                        ? "This signs this device out of DM right away. To come back you need the DM link or an invite from another DM device."
                        : "Sign this device out of DM? Its sockets close now and its unused invites stop working."
                  }
                  onConfirm={() =>
                    act(d.sessionId, async () => {
                      const signOut = () =>
                        api.revokeDmDevice(roomId, d.sessionId).catch((err: unknown) => {
                          // Another DM, or a DM link replaced while this waited its turn, signed it out already.
                          if (!(err instanceof ApiError && err.code === "not_found")) throw err;
                        });
                      await (d.current ? signOutUnlessDmLink(roomId, signOut) : signOut());
                      await load();
                    })
                  }
                >
                  <span style={{ display: "grid", gap: theme.space(0.5), minWidth: 0 }}>
                    <span style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: theme.space(2) }}>
                      <span style={{ minWidth: 0, fontSize: theme.font.input, fontWeight: theme.weight.strong, lineHeight: theme.leading.tight, overflowWrap: "anywhere" }}>{d.display ? "Table display" : d.device}</span>
                      {d.current ? <Tag tone="muted">This device</Tag> : null}
                    </span>
                    {/* Whole, never cut: who it belongs to and when it was last seen is how a DM spots a stranger. */}
                    <span style={{ fontSize: theme.font.small, lineHeight: theme.leading.body, color: theme.color.textMuted, overflowWrap: "anywhere" }}>
                      {`${d.display ? d.device : (ownerName(d.memberId) ?? "A former member")}. ${deviceSeenText(d, Date.now())}.`}
                    </span>
                  </span>
                </ConfirmAction>
              </li>
            ))}
          </ul>
        ) : null}
        <Acts>
          {!invite ? (
            <Act {...ADD_DEVICE} busy={working.has("mint")} busyWords="Making an invite" disabled={replacing || (working.size > 0 && !working.has("mint"))} onClick={() => void mint()}>
              Add a DM device
            </Act>
          ) : null}
          <Act icon="retry" busy={refreshing} busyWords="Refreshing" disabled={working.size > 0} onClick={() => void refresh()}>
            Refresh
          </Act>
        </Acts>
        {invite ? (
          <StandIn {...ADD_DEVICE}>
            <InviteCard
              link={invite.link}
              expiresAt={invite.expiresAt}
              used={used}
              minting={working.has("mint")}
              onAnother={() => void mint()}
              onDone={() => {
                setInvite(null);
                void load();
              }}
            />
          </StandIn>
        ) : null}
        <ErrorText>{refused?.why ?? error}</ErrorText>
      </KeptFold>
      <KeptFold title="DM link" {...fold("dmLink")} search="menu.members.dm-link" waits={newLink ? "New link not saved yet" : replacing ? "Replacing the DM link" : null}>
        {newLink ? (
          <>
            <StandIn {...REPLACE_LINK}>
              <Notice tone="warning" role="status">
                This is the new DM link. Every other DM device was signed out, co-DMs included, and needs it to come back.
                Keep it somewhere safe, away from the players. It is not shown again once you press I saved it or close this
                page.
              </Notice>
            </StandIn>
            {/* The link stays readable and can be saved: it may be the only key left, and the server may never be able to say. */}
            {unconfirmed ? (
              <>
                <Notice role="status">The server can't confirm this link right now. It may have been replaced.</Notice>
                <Acts>
                  <Act icon="retry" busy={refreshing} busyWords="Checking the new DM link" onClick={() => void refresh()}>
                    Check again
                  </Act>
                </Acts>
              </>
            ) : null}
            <SecretLink value={newLink} label="New DM link" noun="DM" />
            <div style={{ display: "grid", justifyItems: "center" }}>
              <QrCode value={newLink} label="QR code of the new DM link" />
            </div>
            <Line>
              <Leave onClick={() => forgetDmLink(roomId)}>I saved it</Leave>
            </Line>
          </>
        ) : (
          <ConfirmAction
            about={roomId}
            label="Replace the DM link"
            sign="link"
            {...REPLACE_LINK}
            busy={replacing}
            busyWords="Replacing the DM link"
            warning="Every other DM device and every co-DM loses DM right now, and the old link stops working. The new link is shown once. Replace it?"
            onConfirm={replace}
          >
            <Help>
              If the DM link leaked, replace it. The old link and every unused invite stop working at once, and every other
              DM device is signed out, co-DMs included. Only this device stays a DM.
            </Help>
          </ConfirmAction>
        )}
        <ErrorText>{replacement?.at === "refused" ? replacement.why : null}</ErrorText>
      </KeptFold>
    </>
  );
}

export function DeleteRoom() {
  const roomId = useRoomView((s) => s.roomId);
  const fold = useFolds(membersFoldsSlot);
  const metaName = useRoomView((s) => s.view?.meta.name ?? "");
  // The server confirms against the name stored with the room, which can
  // differ from the name in the top bar after a rename.
  const [storedName, setStoredName] = useState<string | null>(null);
  const [typed, setTyped] = useState("");
  // The name typed to delete the room keeps the sheet from a swipe's close (docs/design/design-v1-sheet-swipe.md 4.5).
  useUnsavedInput(typed.trim() !== "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    api.getRoom(roomId).then(
      (room) => live && setStoredName(room.name),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [roomId]);
  const name = storedName ?? metaName;
  const matches = typed.trim() !== "" && typed.trim() === name.trim();
  return (
    <KeptFold title="Delete this room" {...fold("delete")} search="menu.members.delete" waits={busy ? "Deleting the room" : typed.trim() !== "" ? "Room name typed, not deleted" : null}>
      <Help>Deletes the room for everyone: every scene, token, character, the log and every image. It cannot be undone. Download a backup first if you might want it back.</Help>
      <Type
        label={`Type the room name, ${name}, to confirm`}
        search="menu.members.delete.name"
        value={typed}
        autoComplete="off"
        onChange={(e) => {
          setTyped(e.target.value);
          setError(null);
        }}
      />
      <ConfirmAction
        about={aboutOf(roomId, typed)}
        label="Delete room"
        searchOff="menu.members.delete.name"
        disabled={!matches}
        busy={busy}
        busyWords="Deleting the room"
        warning={`${name.trim()} goes for everyone, with every scene, token, character, the log and every image. It cannot be undone.`}
        onConfirm={async () => {
          setBusy(true);
          setError(null);
          try {
            await api.deleteRoom(roomId, typed.trim());
            forgetRoom(roomId);
            forgetDmLink(roomId);
            setHomeNotice(`The room ${name.trim()} was deleted for everyone.`);
            navigate("/");
          } catch (err) {
            setError(errorText(err));
            setBusy(false);
          }
        }}
      />
      <ErrorText>{error}</ErrorText>
    </KeptFold>
  );
}
