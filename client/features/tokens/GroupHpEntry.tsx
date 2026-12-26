import { useId, useLayoutEffect, useMemo } from "react";
import type { Token } from "#shared/model.ts";
import type { EntryStatus, WaysForm } from "../../canvas/barButtons.ts";
import { VISUALLY_HIDDEN } from "../../lib/a11y.ts";
import { useRoomView } from "../../state/view.ts";
import { groupAccess, hpTargets, leftOut, type HpTarget } from "./groupHp.ts";
import type { HpPlace } from "./hpDraft.ts";
import { HpEntry, type HpRest } from "./HpSection.tsx";
import { Note } from "./ui.tsx";
import { useLabels } from "../../state/labels.ts";

const NO_CHARACTERS = {};

/** The words for a group none of whose HP this viewer may change, or that has none. */
const noneWords = (targets: readonly HpTarget[]) => (targets.every((t) => t.hpLess) ? "None of them has HP." : "You cannot change the HP of any of them.");

/** What this viewer may do to each selected creature's HP, and to all of them through one entry (groupHp.ts). */
export function useGroupHp(tokens: readonly Token[]): { targets: HpTarget[]; access: "all" | "relative" | "none" } {
  const you = useRoomView((s) => s.you);
  const characters = useRoomView((s) => s.view?.characters ?? NO_CHARACTERS);
  const playersApplyDamage = useRoomView((s) => s.view?.meta.settings.playersApplyDamage ?? false);
  const labels = useLabels();
  const targets = useMemo(
    () => hpTargets(tokens, { role: you?.role ?? "player", memberId: you?.memberId, characters, playersApplyDamage, labels }),
    [tokens, you, characters, playersApplyDamage, labels],
  );
  return { targets, access: groupAccess(targets) };
}

/**
 * One damage or healing entry for every selected creature, in the group's
 * action bar and the initiative tracker. It names whoever this viewer may
 * not change, so a player sees why their friend's HP stayed put, and whoever
 * has no HP, such as a spell's effect. On an upright
 * phone's resting strip its notes go to the strip's status line, the
 * first of them while the field is empty, and stay the field's
 * description (docs/design/design-v1-bar-compact.md 3.3).
 */
export function GroupHpEntry(props: { tokens: readonly Token[]; place: HpPlace; rest?: HpRest; ways?: WaysForm; onHolds?(holds: boolean): void }) {
  const { targets, access } = useGroupHp(props.tokens);
  const left = targets.filter(leftOut).map((t) => t.name);
  const names = (of: readonly HpTarget[]) => of.map((t) => t.name).join(", ");
  const none = targets.filter((t) => t.hpLess);
  const theirs = targets.filter((t) => !t.hpLess && t.access === "none");
  const notes = [
    ...(theirs.length > 0 ? [`Leaves out ${names(theirs)}: you cannot change their HP.`] : []),
    ...(none.length > 0 ? [`Leaves out ${names(none)}: no HP.`] : []),
    ...(access === "relative" && targets.some((t) => !t.hpLess && t.access === "all") ? ["Damage and healing only, since some of them are not yours."] : []),
  ];
  const notesId = useId();
  const resting = props.rest?.resting === true;
  const onStatus = props.rest?.onStatus;
  // With no entry to say it, the strip's status line still says why there is none.
  const noneSaid = access === "none" ? JSON.stringify({ error: null, dead: null, preview: null, typed: false, crit: false, reach: 0, left, standing: noneWords(targets) } satisfies EntryStatus) : null;
  useLayoutEffect(() => {
    if (noneSaid !== null && onStatus) onStatus(JSON.parse(noneSaid) as EntryStatus);
  }, [noneSaid, onStatus]);
  if (access === "none") return resting ? null : <Note>{noneWords(targets)}</Note>;
  return (
    <>
      <HpEntry
        targets={targets}
        access={access}
        place={props.place}
        rest={props.rest}
        ways={props.ways}
        onHolds={props.onHolds}
        standing={notes[0] ?? null}
        describedBy={resting && notes.length > 0 ? notesId : undefined}
      />
      {resting ? (
        <div id={notesId} style={VISUALLY_HIDDEN}>
          {notes.join(" ")}
        </div>
      ) : (
        notes.map((note) => <Note key={note}>{note}</Note>)
      )}
    </>
  );
}
