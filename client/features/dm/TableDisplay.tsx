import { useEffect, useRef, useState } from "react";
import { ErrorText } from "../../components/Field.tsx";
import { KeptFold } from "../../components/KeptFold.tsx";
import { Act, ActionRow, Acts, GoLink, Leave, Line, Main, Part, TurnOn } from "../../components/kinds/index.ts";
import { Notice } from "../../components/Notice.tsx";
import { Help } from "../../components/Panel.tsx";
import { QrCode } from "../../components/QrCode.tsx";
import { StandIn } from "../../components/StandIn.tsx";
import { api, ApiError, type DisplayCode } from "../../lib/api.ts";
import { useShareOrigin } from "../../lib/shareOrigin.ts";
import { theme } from "../../lib/theme.ts";
import { useRoomView } from "../../state/view.ts";
import { formatDisplayCode } from "../display/logic.ts";
import { SecretLink } from "./controls.tsx";
import { absoluteLink, inviteCountdown } from "./invite.ts";
import { usePreview } from "./previewContext.ts";
import { displaysSummary, displaysText, setShowView, useShowView } from "./tableDisplay.ts";

/* The places in the room search of the two buttons, both of which give way to a code. */
const ADD_TV = { search: "dm.display.add" };
const OPEN_HERE = { search: "dm.display.open" };

/**
 * The DM panel's Table display section (docs/design/design-v1-dm-tools.md 3.1).
 *
 * - "Open on this device" is for a laptop wired to the TV: a new window
 *   redeems a fresh code and draws only from the display's own session, so
 *   a hidden monster dragged here never shows there. It is still this
 *   browser, which holds the DM's sign-in too.
 * - "Add a TV" is for a TV's own browser or a spare device, which then
 *   holds nothing of the DM's: the code large, grouped for a remote, its
 *   link and the link's QR code, good once within 10 minutes.
 *
 * Displays also show in Members, DM devices, where each can be signed out.
 * It folds (docs/design/design-v1-panel-groups.md 6.2) and stays mounted, so
 * a code on screen keeps counting down while folded.
 */
export function TableDisplaySection(props: { fold: { open: boolean; onToggle(): void } }) {
  const roomId = useRoomView((s) => s.roomId);
  const displays = useRoomView((s) => s.displays ?? 0);
  const showView = useShowView(roomId);
  const preview = usePreview() !== null;
  const off = preview ? "Not available while viewing as a player." : undefined;
  const [code, setCode] = useState<DisplayCode | null>(null);
  const [busy, setBusy] = useState<"open" | "add" | null>(null);
  const busyRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [blocked, setBlocked] = useState<DisplayCode | null>(null);

  const mint = async (what: "open" | "add", then: (c: DisplayCode) => void, onFail?: () => void) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(what);
    setError(null);
    try {
      then(await api.mintDisplayCode(roomId));
    } catch (err) {
      onFail?.();
      setError(mintErrorText(err));
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  };

  const openHere = () => {
    // Opened by the tap itself, before the code arrives, or a browser's popup blocker refuses it.
    const win = window.open("about:blank", "_blank");
    void mint(
      "open",
      (c) => {
        if (!win || win.closed) {
          setBlocked(c);
          return;
        }
        win.opener = null;
        win.location.href = c.link;
      },
      () => win?.close(),
    );
  };

  return (
    <KeptFold title="Table display" {...props.fold} value={displaysSummary(displays)} search="dm.display">
      <Help>
        Show the map on a TV for the table, as the players see it, with nothing else on it. On the TV, open RaccoonVTT
        and choose Set up this screen.
      </Help>
      <p role="status" style={{ margin: 0, fontSize: theme.font.body14 }}>
        {displaysText(displays)}
      </p>
      <TurnOn
        search="dm.display.show-view"
        help="A display following the DM shows the part of the map this device shows, as you pan and zoom. Only while you view the players' scene."
        on={showView}
        why={off}
        onChange={(on) => setShowView(roomId, on)}
      >
        Show my view on the table display
      </TurnOn>
      {code ? (
        <StandIn {...OPEN_HERE}>
          <StandIn {...ADD_TV}>
            <CodeCard code={code} minting={busy === "add"} onAnother={() => void mint("add", setCode)} onDone={() => setCode(null)} />
          </StandIn>
        </StandIn>
      ) : (
        <Acts>
          <Act {...ADD_TV} busy={busy === "add"} busyWords="Making a code" disabled={busy === "open"} why={off} onClick={() => void mint("add", setCode)}>
            Add a TV
          </Act>
          <Act {...OPEN_HERE} busy={busy === "open"} busyWords="Opening" disabled={busy === "add"} why={off} onClick={openHere}>
            Open on this device
          </Act>
        </Acts>
      )}
      {blocked ? (
        <Notice role="status">
          The browser kept the new window from opening.{" "}
          <GoLink href={blocked.link} out onClick={() => setBlocked(null)}>
            Open the table display
          </GoLink>
          , good for 10 minutes.
        </Notice>
      ) : null}
      <ErrorText>{error}</ErrorText>
    </KeptFold>
  );
}

export function mintErrorText(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.code === "too_many_codes") return "There are already 3 unused display codes. Use one, or wait up to 10 minutes for them to expire.";
    if (err.code === "dm_only" || err.code === "no_access") return "Only a DM device can do that. This device may have been signed out.";
    return err.message;
  }
  return "Something went wrong. Try again.";
}

/** Ticks once a second while the code is on screen and still good, then stops. */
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

/**
 * The code at the size the TV's own code page shows it (features/display),
 * so the DM can read it out across the table while someone types it with
 * the TV's remote. A table display size, outside the interface's scale.
 */
const CODE_PX = 36;

/** The code's type. Its zero is slashed, in the code and where the help under it names that zero. */
const CODE_FACE = { fontFamily: theme.font.mono, fontVariantNumeric: "slashed-zero" } as const;

/** The code large enough to read across a room and type with a remote, with its link and QR code. */
export function CodeCard(props: { code: DisplayCode; minting: boolean; onAnother(): void; onDone(): void }) {
  const countdown = useCountdown(props.code.expiresAt);
  const origin = useShareOrigin();
  const url = absoluteLink(props.code.link, origin);
  return (
    <div style={{ padding: theme.space(3), borderRadius: theme.radius.md, border: `${theme.line.border}px solid ${theme.color.border}`, background: theme.color.bg, minWidth: 0 }}>
      {countdown.expired ? (
        <Part>
          <Notice role="status">This code expired. Make a new one.</Notice>
          <ActionRow
            main={
              <Main busy={props.minting} busyWords="Making a code" onClick={props.onAnother}>
                New code
              </Main>
            }
            leave={<Leave onClick={props.onDone}>Done</Leave>}
          />
        </Part>
      ) : (
        <Part>
          <div style={{ display: "grid", justifyItems: "center", gap: theme.space(2) }}>
            <span style={{ fontSize: theme.font.small, color: theme.color.textMuted }}>Type this on the TV</span>
            <strong
              aria-label={`Display code ${props.code.code.split("").join(" ")}`}
              style={{ ...CODE_FACE, fontSize: CODE_PX, letterSpacing: "0.08em", lineHeight: theme.leading.tight, textAlign: "center", overflowWrap: "anywhere" }}
            >
              {formatDisplayCode(props.code.code)}
            </strong>
            <Help style={{ textAlign: "center" }}>
              <span style={CODE_FACE}>0</span> is zero and <span style={CODE_FACE}>1</span> is one. A code has no letters O, I or L.
            </Help>
            <span aria-live="polite" style={{ fontVariantNumeric: "tabular-nums", fontSize: theme.font.body14 }}>
              Valid for 10 minutes, once. {countdown.text}.
            </span>
            <QrCode value={url} label="QR code of the table display link" />
          </div>
          <Help>Or scan the QR code with the device that will be the display, or open the link on it.</Help>
          <SecretLink value={url} label="Table display link" noun="display" />
          <Line>
            <Leave onClick={props.onDone}>Done</Leave>
          </Line>
        </Part>
      )}
    </div>
  );
}
