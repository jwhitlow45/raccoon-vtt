import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode, type RefObject } from "react";
import { useStore } from "zustand";
import type { LogEntry } from "#shared/model.ts";
import { Icon } from "../../components/Icon.tsx";
import { Act } from "../../components/kinds/index.ts";
import { Press } from "../../components/kinds/Press.tsx";
import { VISUALLY_HIDDEN } from "../../lib/a11y.ts";
import { handFocusNow } from "../../lib/handFocus.ts";
import { PRESS_AGAIN_MS } from "../../lib/pressAgain.ts";
import { theme } from "../../lib/theme.ts";
import { useRoomUi, useRoomView } from "../../state/view.ts";
import { useAskHpFill } from "../tokens/hpDraft.ts";
import { appliedTo, fillEntry, keepOrder, keptChips, NOTHING_YET, onItsWay, pressChip, rollApplied, rowLine, turnChips, useApplyEnv, type RollApplied } from "./apply.ts";
import { useChipsRoom, type ShownRoll } from "./chipsRoom.ts";
import { landingsRoom } from "./roomLandings.ts";
import { appliedName, applyTargets, chipKey, chipName, MAX_APPLY_CHIPS, moreWords, offersChips, onView, rollChip, rollOrigin, stableTargets, type ApplyTarget } from "./targets.ts";
import { useLabels } from "../../state/labels.ts";

const ROW: CSSProperties = { display: "flex", flexWrap: "wrap", alignItems: "center", gap: theme.space(1) };
/** Each chip grows to share the line it stands on, so one that wraps alone fills its line rather than stand by itself. */
const CHIP: CSSProperties = { flex: "1 1 auto", maxWidth: "100%", display: "grid", gridTemplateColumns: "minmax(0, 1fr)" };
/** Things drawn over one another share this cell, which is as large as the largest of them. */
const STACKED = "1 / 1";
const RUN: CSSProperties = { ...ROW, gridArea: STACKED, alignSelf: "start", minWidth: 0 };

/** The row's visible label. The group says it, so a screen reader does not hear it twice. */
function RowLabel() {
  return (
    <span aria-hidden="true" style={{ fontSize: theme.font.small, color: theme.color.textMuted, marginRight: theme.space(1) }}>
      Apply to
    </span>
  );
}

/**
 * One creature's chip: an Act whose spinner and then whose check stand before
 * the name, in room held from its first draw, so neither moves the row. An
 * Act has no sign for "done", so the chip draws its own from the kind's
 * button.
 */
function Chip(props: { name: string; says?: string; busy?: boolean; landed?: boolean; onPress?(e: MouseEvent): void }) {
  const done = { before: <Icon name="check" size="sm" />, words: props.name };
  return (
    <Press
      kind="act"
      state={props.landed ? "off" : "rest"}
      face={props.landed ? done : { words: props.name }}
      others={[done]}
      busy={props.busy}
      // Not `disabled`: a pressed chip keeps its focus, and a press still says why nothing happens.
      aria-disabled={props.landed ? true : undefined}
      data-disabled-look={props.landed ? "readonly" : undefined}
      aria-label={props.says}
      onClick={props.onPress}
    />
  );
}

/**
 * The chips' place, as tall as the tallest four neighbors in the order need,
 * wherever the four on view start. Each run is drawn unseen in the place's
 * one cell, so its height follows from the order alone and More creatures
 * under it never moves on a press. The unseen runs wrap as the chips do,
 * the label included, since a run without it could stand a line shorter.
 */
function ChipPlace(props: { targets: readonly ApplyTarget[]; space: RefObject<HTMLDivElement | null>; /** How tall it stands where the chips scroll in it, or null at its full height. */ height: number | null; children: ReactNode }) {
  const { targets, height } = props;
  return (
    <div
      ref={props.space}
      data-apply-chips=""
      data-chips-scroll={height === null ? undefined : ""}
      style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", alignContent: "start", gridColumn: "1 / -1", ...(height === null ? null : { maxHeight: height, overflowY: "auto" }) }}
    >
      {targets.length > MAX_APPLY_CHIPS
        ? targets.map((first) => (
            <div key={first.holder} aria-hidden="true" inert data-chip-room="" style={{ ...RUN, visibility: "hidden" }}>
              <RowLabel />
              {onView(targets, first.holder).map((to) => (
                <span key={to.holder} style={CHIP}>
                  <Chip name={to.name} />
                </span>
              ))}
            </div>
          ))
        : null}
      {props.children}
    </div>
  );
}

/**
 * The chips under one roll's result, its lines as the receipt holds them:
 * four at a time in the order they were first drawn in, all alike, one the
 * roll is applied to with a check in its place, whichever device did it.
 * Nothing where the roll is no
 * damage, where this viewer gets none (targets.ts offersChips), or once
 * nobody is left to name and nothing is left to say. Pinned at the top of
 * a short Dice panel they scroll in a space of their own (chipsRoom.ts),
 * and the words then stand beside More creatures, where one or two lines of
 * them take no height. In a shorter one the whole roll scrolls with the
 * panel.
 */
export function ApplyTo(props: { lines: readonly LogEntry[]; /** What the Dice panel last showed, where this is its newest roll (chipsRoom.ts). */ shown?: ShownRoll; style?: CSSProperties }) {
  const you = useRoomView((s) => s.you);
  const view = useRoomView((s) => s.view);
  const labels = useLabels();
  const sceneId = useRoomView((s) => s.sceneId);
  const selected = useRoomView((s) => s.local.selectedIds);
  const local = useRoomView((s) => s.local);
  const ui = useRoomUi();
  const env = useApplyEnv();
  const askFill = useAskHpFill();
  const chip = useMemo(() => rollChip(props.lines), [props.lines]);
  const key = chip ? chipKey(chip) : null;
  const state: RollApplied = useStore(env.applies, (s) => (key !== null ? (s.rolls[key] ?? NOTHING_YET) : NOTHING_YET));
  const known = useRoomView(landingsRoom);
  const applied = useMemo(() => (key !== null ? appliedTo(known, key, state) : []), [known, key, state]);
  const first = props.lines[0]?.data;
  const mine = first?.type === "dice" && you !== null && first.by === you.memberId;
  const offered = you !== null && view !== null && chip !== null && offersChips(you, mine, view.meta.settings.playersApplyDamage);
  const { targets, from } = useMemo(() => {
    if (!offered || !view || !you) return { targets: [] as ApplyTarget[], from: undefined };
    const input = { labels, view, you, sceneId, origin: rollOrigin(props.lines), selected };
    return stableTargets(state, applyTargets({ ...input, cap: Infinity }), keptChips(state, applied), input);
  }, [offered, view, you, sceneId, props.lines, selected, state, applied, labels]);
  // The order is kept as it is drawn, so the card, the newest roll and a later draw of either show the same.
  const order = targets.map((t) => t.holder);
  const orderKey = JSON.stringify([order, from]);
  useLayoutEffect(() => {
    if (offered && key !== null) keepOrder(env.applies, key, order, from);
  }, [env.applies, key, offered, orderKey]); // eslint-disable-line react-hooks/exhaustive-deps

  /*
   * When this roll's chips came onto this surface, on the clock of
   * Event.timeStamp. They may have come under a finger that was tapping
   * something else, as the second tap of a double tap on Damage in a panel
   * that went back to its top, so a press just after does nothing. Each
   * surface keeps its own: the Dice panel draws a thrown roll a second after
   * the turn card, which may be pressed just then.
   */
  const came = useRef(-Infinity);
  const some = targets.length > 0;
  useLayoutEffect(() => {
    if (some) came.current = performance.now();
  }, [key, some]);
  const justCame = (at: number) => at - came.current < PRESS_AGAIN_MS;

  const more = targets.length > MAX_APPLY_CHIPS;
  const group = useRef<HTMLDivElement>(null);
  // More creatures while it has focus. When the order falls to four it goes, and focus goes to the group, never to a chip, whose Enter would change a creature's HP.
  const focused = useRef<HTMLButtonElement | null>(null);
  useLayoutEffect(() => {
    if (more || focused.current === null) return;
    handFocusNow(group.current, focused.current, [":scope"]);
    focused.current = null;
  }, [more]);

  const line = view ? rowLine(state, applied, view, labels) : { text: "", error: false };
  /*
   * The line is said aloud for what this page pressed, and not where another
   * device's hit or Undo changes it. `heard` is the line as this page's own
   * part of it last changed, null once the log alone changed it.
   */
  const ownPart = JSON.stringify([state.said, state.again, state.taken]);
  const [heard, setHeard] = useState<{ part: string; line: string | null }>({ part: ownPart, line: line.text });
  if (heard.part !== ownPart) setHeard({ part: ownPart, line: line.text });
  else if (heard.line !== null && heard.line !== line.text) setHeard({ part: ownPart, line: null });
  const spoken = heard.part === ownPart && heard.line === line.text;
  // What More creatures said on this surface, until the visible line next changes: the old line is not said again after it.
  const [turned, setTurned] = useState<{ words: string; line: string } | null>(null);
  const standing = turned !== null && turned.line === line.text;
  useLayoutEffect(() => {
    if (turned !== null && !standing) setTurned(null);
  }, [turned, standing]);

  const chips = useRef<HTMLDivElement>(null);
  const room = useChipsRoom(chips, key, JSON.stringify(targets.map((t) => t.name)), props.shown);
  const beside = typeof room === "number" && more;

  if (!offered || !chip || !you || !view || key === null) return null;
  if (targets.length === 0 && line.text === "") return null;
  const dm = you.role === "dm";
  const checked = new Set(applied.map((hit) => hit.holder));
  const turn = (at: number) => {
    if (justCame(at)) return;
    const next = turnChips(env.applies, key, targets, at);
    if (!next) return;
    setTurned({ words: moreWords(next.shown.map((t) => t.name), next.start), line: rowLine(rollApplied(env.applies, key), applied, view, labels).text });
    // In a space of their own the new four start at their first chip. Nothing else may scroll on this press: a chip would take the button's place under the finger.
    if (chips.current) chips.current.scrollTop = 0;
  };
  return (
    <div data-apply-to="" data-loose={room === "loose" ? "" : undefined} style={{ display: "grid", gridTemplateColumns: beside ? "auto minmax(0, 1fr)" : "minmax(0, 1fr)", rowGap: theme.space(1), columnGap: theme.space(2), ...props.style }}>
      {targets.length > 0 ? (
        <>
          <ChipPlace space={chips} height={typeof room === "number" ? room : null} targets={targets}>
            <div ref={group} role="group" aria-label="Apply to" tabIndex={-1} style={RUN}>
              <RowLabel />
              {onView(targets, from).map((to) => {
                const busy = onItsWay(state, to.holder);
                const landed = !busy && checked.has(to.holder);
                return (
                  <span key={to.holder} style={CHIP}>
                    <Chip
                      name={to.name}
                      says={landed ? appliedName(chip, to.name) : chipName(chip, to.name, dm)}
                      busy={busy}
                      landed={landed}
                      onPress={(e) => {
                        if (!justCame(e.timeStamp)) pressChip(env, chip, to, () => fillEntry(ui, local, askFill, chip, to), e.timeStamp);
                      }}
                    />
                  </span>
                );
              })}
            </div>
          </ChipPlace>
          {more ? (
            <span style={{ display: "grid", alignSelf: beside ? "start" : undefined }}>
              <Act aria-label="More creatures for this roll" data-more-creatures="" onFocus={(e) => (focused.current = e.currentTarget)} onBlur={() => (focused.current = null)} onClick={(e) => turn(e.timeStamp)}>
                More creatures
              </Act>
            </span>
          ) : null}
        </>
      ) : null}
      {line.text ? (
        <p aria-hidden={spoken || standing ? true : undefined} style={{ margin: 0, ...(beside ? { alignSelf: "center" } : null), fontSize: theme.font.small, lineHeight: theme.leading.body, color: line.error ? theme.color.dangerText : theme.color.textMuted, overflowWrap: "anywhere" }}>
          {line.text}
        </p>
      ) : null}
      {/* Always mounted, so the line is said once as it changes, as an HP Apply's is. */}
      <span role="status" style={VISUALLY_HIDDEN}>
        {standing ? turned.words : spoken ? line.text : ""}
      </span>
    </div>
  );
}
