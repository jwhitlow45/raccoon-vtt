import { useState, type FormEvent, type ReactNode } from "react";
import { ActionRow, Fold, Main, Type } from "../components/kinds/index.ts";
import { Card } from "../components/Field.tsx";
import { api, ApiError } from "../lib/api.ts";
import { parseClaimInput, type ClaimInput } from "../lib/links.ts";
import { navigate } from "../lib/navigation.ts";
import { parseRoomId, roomPath } from "../lib/roomId.ts";
import { once } from "../lib/once.ts";
import { theme } from "../lib/theme.ts";
import { useHere } from "../lib/useHere.ts";

/** Opens a whole DM link or invite pasted into a field, the same way as opening it, so the claim page asks who it is and takes the secret back out of the address bar. */
export function openClaim(claim: Exclude<ClaimInput, { kind: "bareInvite" }>): void {
  navigate(`${roomPath(claim.roomId)}#${claim.kind}=${claim.secret}`);
}

/**
 * "DM sign-in" (design section 10.2). An iPhone Home Screen
 * app keeps its own cookies and opens tapped links in Safari, so pasting the
 * link here is how a DM signs in inside the installed app.
 *
 * A full link goes to the room page with its fragment, which claims it the
 * same way as opening the link. A bare invite token has no room in it, so it
 * is sent here first: a device already in the room is signed in at once,
 * and any other is told the room, then goes on to the claim page with the
 * invite as a link, where it picks who it is. Asking spends nothing.
 *
 * `foot` is a line about this way in, under the form in the same card.
 * `folds` makes it one line that opens, for a player's way in, where only
 * the odd DM looks for it. What was typed stays while it is shut.
 */
export function DmLinkEntry(props: { title?: string; hint?: string; foot?: ReactNode; folds?: boolean }) {
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const parsed = parseClaimInput(input);
  // An invite checked on a slow line must not take the page the person went on to meanwhile to its room.
  const here = useHere();

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!parsed) {
      setError("That is not a DM link or invite. Paste the whole link.");
      return;
    }
    if (parsed.kind !== "bareInvite") {
      openClaim(parsed);
      return;
    }
    setBusy(true);
    try {
      const res = await once(`bare:${parsed.secret}`, () => api.redeemBareInvite({ token: parsed.secret }));
      if (here.current) navigate(roomPath(res.roomId));
    } catch (err) {
      if (!here.current) return;
      const named = err instanceof ApiError && err.code === "choose_member" ? err.detail.roomId : null;
      const roomId = typeof named === "string" ? parseRoomId(named) : null;
      if (roomId) {
        navigate(`${roomPath(roomId)}#invite=${parsed.secret}`);
        return;
      }
      setError(
        err instanceof ApiError && err.status !== 0 && err.status !== 429 && err.status !== 503
          ? "That invite has expired or was already used. Ask for a new one."
          : err instanceof Error
            ? err.message
            : "Something went wrong.",
      );
    } finally {
      setBusy(false);
    }
  }

  const form = (
    <form onSubmit={submit} style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(3) }}>
      <Type
        label="DM link or invite"
        value={input}
        onChange={(e) => setInput(e.target.value)}
        placeholder="https://…/r/K7QH-2MXA#dm=…"
        autoCapitalize="none"
        autoCorrect="off"
        autoComplete="off"
        spellCheck={false}
        hint={props.hint ?? "Paste the DM link you saved, or an invite from another DM device."}
        error={error}
      />
      {/* Beside a page's own main way in, so it is drawn as one of the others. */}
      <ActionRow
        main={
          <Main solid={false} submit busy={busy} busyWords="Checking" disabled={!busy && input.trim() === ""}>
            Continue
          </Main>
        }
      />
    </form>
  );
  if (props.folds) {
    return (
      <Fold title="I have a DM link or invite" level={2} open={open} onToggle={() => setOpen((was) => !was)} keep>
        {form}
      </Fold>
    );
  }
  return (
    <Card title={props.title ?? "DM sign-in"}>
      {form}
      {props.foot}
    </Card>
  );
}
