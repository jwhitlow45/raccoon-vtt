import { useEffect, useRef, useState, type FormEvent } from "react";
import { Card, ErrorText, Page } from "../components/Field.tsx";
import { ActionRow, Go, GoRow, Main, Together, Type } from "../components/kinds/index.ts";
import { RowDot } from "../components/Row.tsx";
import { api, ApiError, type DmClaimChoice, type MemberSummary } from "../lib/api.ts";
import { rememberedName, rememberName } from "../lib/device.ts";
import type { FragmentSecret } from "../lib/links.ts";
import { navigate, replaceUrl } from "../lib/navigation.ts";
import { once } from "../lib/once.ts";
import { roomPath } from "../lib/roomId.ts";
import { theme } from "../lib/theme.ts";
import { useHere } from "../lib/useHere.ts";
import { claimRefusal, tryAgain } from "./claimRefusal.ts";
import { holdRetry, ROOM_STILL_FULL } from "./joinChallenge.ts";
import { HomeHeader } from "./Home.tsx";

type Phase =
  | { kind: "checking" }
  | { kind: "claiming" }
  | { kind: "choose"; dmMembers: MemberSummary[]; notice: string | null }
  | { kind: "error"; message: string; retry: boolean };

function noGrant(err: unknown): boolean {
  return err instanceof ApiError && (err.status === 401 || err.status === 403 || err.status === 404);
}

/**
 * Opening a DM link (`#dm=`) or a device invite (`#invite=`), design section
 * 10.2. The secret is posted, then removed from the address bar with
 * replaceState, so it does not linger in the URL or the history.
 *
 * A device that already has a member in the room is upgraded without
 * questions. A device that is already a DM device skips the post, so it
 * never spends an invite. Any other device is asked who it is: most often
 * the same DM on a second phone or laptop, who picks their own member
 * ("This is me"), so one person stays one member with one undo history and
 * one set of whispers. A co-DM joins as someone new with a name.
 */
export function Claim(props: { roomId: string; fragment: FragmentSecret; onDone(): void }) {
  const { roomId, fragment, onDone } = props;
  const [phase, setPhase] = useState<Phase>({ kind: "checking" });
  // The last pick or typed name, so Try again after a full room sends it again rather than asking who this is a second time.
  const lastChoice = useRef<DmClaimChoice | null>(null);
  // Try again sent the kept choice again. The error card stays up with its button checking, so a room that is still full visibly answered again.
  const [rechecking, setRechecking] = useState(false);

  // Gone once the person went Back or on to another page. What an answer does to the address then would take that page to this room.
  const here = useHere();

  function finish() {
    if (!here.current) return;
    replaceUrl(roomPath(roomId));
    onDone();
  }

  async function claim(choice: DmClaimChoice = {}, notice: string | null = null, again = false) {
    // The check of who this is came back to nobody, and nothing is signed in behind their back.
    if (!here.current) return;
    const startedAt = Date.now();
    if (again) setRechecking(true);
    else setPhase({ kind: "claiming" });
    lastChoice.current = choice;
    try {
      // Each choice has its own key. Asking (no choice) is answered with a
      // refusal, which `once` forgets, and one pick must never be handed the
      // answer to another.
      const key = `${fragment.kind}:${fragment.secret}:${choice.memberId ?? ""}:${choice.name ?? ""}`;
      await once(key, () =>
        fragment.kind === "dm"
          ? api.claimDm(roomId, { key: fragment.secret, ...choice })
          : api.redeemInvite(roomId, { token: fragment.secret, ...choice }),
      );
      if (choice.name) rememberName(choice.name);
      finish();
    } catch (err) {
      const refusal = claimRefusal(fragment.kind, err, choice.memberId !== undefined, again);
      // A fast answer would redraw the card before anyone saw the button check.
      await holdRetry(startedAt, again && refusal.phase.kind === "error" && refusal.phase.message === ROOM_STILL_FULL);
      if (!here.current) return;
      if (refusal.dropSecret) replaceUrl(roomPath(roomId));
      if (refusal.phase.kind === "reask") void claim({}, refusal.phase.notice);
      else if (refusal.phase.kind === "choose") setPhase({ ...refusal.phase, notice });
      else setPhase(refusal.phase);
    } finally {
      if (again) setRechecking(false);
    }
  }

  function start() {
    setPhase({ kind: "checking" });
    once(`me:${roomId}:${fragment.secret}`, () => api.getMe(roomId)).then(
      (me) => (me.role === "dm" ? finish() : void claim()),
      (err: unknown) => {
        // No member here, so the claim goes without a choice, and the
        // answer lists the room's DM members to choose from.
        if (noGrant(err)) void claim();
        else setPhase({ kind: "error", message: err instanceof Error ? err.message : "Something went wrong.", retry: true });
      },
    );
  }

  // Once per link. App gives each link its own Claim (keyed by the secret).
  useEffect(start, []);

  return (
    <Page>
      <HomeHeader title={fragment.kind === "dm" ? "DM link" : "DM device invite"} />
      {phase.kind === "checking" || phase.kind === "claiming" ? (
        <p style={{ color: theme.color.textMuted }}>Signing this device in as a DM…</p>
      ) : null}
      {phase.kind === "choose" ? (
        <ChooseMember
          dmMembers={phase.dmMembers}
          notice={phase.notice}
          onPick={(memberId) => void claim({ memberId })}
          onNew={(name) => void claim({ name })}
        />
      ) : null}
      {phase.kind === "error" ? (
        <Card>
          <ErrorText>{phase.message}</ErrorText>
          <ActionRow
            main={
              phase.retry ? (
                <Main icon="retry" busy={rechecking} busyWords="Checking" onClick={() => tryAgain(lastChoice.current, { start, claim: (choice) => void claim(choice, null, true) })}>
                  Try again
                </Main>
              ) : (
                <Main onClick={onDone}>Continue to the room</Main>
              )
            }
            act={
              <Go
                onClick={() => {
                  navigate("/");
                  onDone();
                }}
              >
                Home
              </Go>
            }
          />
        </Card>
      ) : null}
    </Page>
  );
}

function ChooseMember(props: {
  dmMembers: MemberSummary[];
  notice: string | null;
  onPick(memberId: string): void;
  onNew(name: string): void;
}) {
  const [name, setName] = useState(rememberedName);
  const known = props.dmMembers.length > 0;

  function submit(e: FormEvent) {
    e.preventDefault();
    const trimmed = name.trim();
    if (trimmed) props.onNew(trimmed);
  }

  return (
    <>
      {props.notice ? <ErrorText>{props.notice}</ErrorText> : null}
      {known ? (
        <Card title="Is this you?">
          <p style={{ margin: 0, color: theme.color.textMuted, fontSize: theme.font.body14 }}>
            Opening the DM link on another phone or computer? Pick yourself to carry on as the same DM, with your whispers
            and undo.
          </p>
          <Together>
            {props.dmMembers.map((m) => (
              <GoRow key={m.id} leading={<RowDot color={m.color} />} value="This is me" onClick={() => props.onPick(m.id)}>
                {m.name}
              </GoRow>
            ))}
          </Together>
        </Card>
      ) : null}
      <Card title={known ? "Someone new" : "What should the table call you?"}>
        <form onSubmit={submit} style={{ display: "grid", gap: theme.space(3) }}>
          <p style={{ margin: 0, color: known ? theme.color.textMuted : undefined, fontSize: known ? theme.font.body14 : undefined }}>
            {known ? "A co-DM joins as a new DM member with their own name." : "This device is new to the room."}
          </p>
          <Type
            label="Your name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={80}
            autoComplete="nickname"
            autoFocus={!known}
          />
          <ActionRow
            main={
              <Main submit solid={!known} disabled={name.trim() === ""}>
                {known ? "Join as a new DM" : "Continue as DM"}
              </Main>
            }
          />
        </form>
      </Card>
    </>
  );
}
