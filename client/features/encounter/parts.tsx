import { Fragment, useId, type CSSProperties, type MouseEvent, type ReactNode } from "react";
import type { Effect, InitEntry } from "#shared/model.ts";
import { PILL_FOCUS } from "../../components/HeaderRow.tsx";
import { Line } from "../../components/kinds/index.ts";
import { wear } from "../../components/kinds/look.ts";
import { rises } from "../../components/rowsInPlace.ts";
import { Spinner as SharedSpinner } from "../../components/Loading.tsx";
import { TAG_TONES, type TagTone } from "../../components/tones.ts";
import { VISUALLY_HIDDEN } from "../../lib/a11y.ts";
import { theme } from "../../lib/theme.ts";
import { Icon } from "../../components/Icon.tsx";
import { ChipFace } from "../tokens/EffectIcon.tsx";
import { labelOf } from "../../lib/labels.ts";
import { DISPOSITION_RING, effectChip, initials, initialsLook, initialsOf, type HpLabel } from "../../lib/tokenView.ts";
import { useKeyHint, withKey } from "../../state/shortcuts.ts";
import { useAssets, useRoomView } from "../../state/view.ts";
import { useAskedFirst } from "../rolls/askCard.ts";
import { entryName, onAnotherScene, portraitDisposition, type HpView } from "./logic.ts";
import { clockText, type TimerState } from "./timer.ts";
import { isBloodied } from "#shared/rules/hp.ts";
import { isAssetImage } from "#shared/imageRef.ts";
import { IconDisk } from "../images/IconDisk.tsx";
import { useLabels } from "../../state/labels.ts";

/** The art inside an 18 px chip: as large as its height leaves room for, as the map's chips draw it. */
const CHIP_ART = 14;

/** Small pieces the tracker panel and the top strip share. */

/**
 * A row's picture: the token image, else the character's, else initials on
 * the disposition color. The crop follows the token's crop center and zoom
 * closely enough for a 20 to 40 px circle. `ink` is the initials' color,
 * `textDisabled` inside a control that is off, as every word there is
 * (docs/design/design-v1-look-pass-1.md 1). `dim` fades a dead creature's
 * picture, a state the row shows, so it carries the readonly mark the
 * sweep's disabled-look check reads, as the AC badge does (D-261101-344).
 */
export function Portrait(props: { entry: Pick<InitEntry, "tokenId" | "characterId" | "label">; size: number; ring?: string; dim?: boolean; ink?: string }) {
  const labels = useLabels();
  const { entry, size } = props;
  const assets = useAssets();
  const token = useRoomView((s) => (entry.tokenId !== undefined ? s.view?.tokens[entry.tokenId] : undefined));
  const characterId = entry.characterId ?? (token && "ref" in token.actor ? token.actor.ref : undefined);
  const character = useRoomView((s) => (characterId !== undefined ? s.view?.characters[characterId] : undefined));
  const name = useRoomView((s) => (s.view ? entryName(s.view, entry, labels) : ""));
  const elsewhere = useRoomView((s) => (s.view ? onAnotherScene(s.view, entry) : false));
  // A token's letters are its label's, so a preview draws outlined and never reads "G(".
  const letters = token ? initialsOf(labelOf(labels, token)) : { text: initials(name), preview: false };
  const shown = token?.image ?? character?.defaultImage;
  const image = shown && isAssetImage(shown) ? shown : undefined;
  const color = DISPOSITION_RING[portraitDisposition(token, elsewhere)];
  // The disposition ring sits just outside the disk, as an outline, which follows the round corners and takes no room in the row.
  const frame: CSSProperties = { outline: `${theme.line.strong}px solid ${props.ring ?? color}`, outlineOffset: 0, opacity: props.dim ? 0.45 : 1 };
  const box: CSSProperties = {
    width: size,
    height: size,
    flex: "none",
    borderRadius: theme.radius.round,
    overflow: "hidden",
    display: "grid",
    placeItems: "center",
    background: theme.color.surfaceRaised,
    ...frame,
  };
  // Two letters fit the strip's 22 to 26 px disks at the smallest size, and the rows' 32 and 36 px disks at the next.
  const letterSize = size >= 30 ? theme.font.small : theme.font.tiny;
  if (shown && !isAssetImage(shown)) {
    // A shipped icon on its disk (docs/design/design-v1-dm-tools.md 3.12), initials until its file arrives.
    const text = <span style={{ fontSize: letterSize, fontWeight: theme.weight.bold, ...(props.ink ? { color: props.ink } : null), ...initialsLook(letters.preview, props.ink) }}>{letters.text}</span>;
    return <IconDisk icon={shown.icon} color={shown.color} width={size} shape="circle" style={frame} fallback={text} readonly={props.dim} />;
  }
  if (!image) {
    return (
      <span aria-hidden data-disabled-look={props.dim ? "readonly" : undefined} style={{ ...box, color: props.ink ?? (elsewhere ? theme.color.textMuted : theme.color.text), fontSize: letterSize, fontWeight: theme.weight.bold }}>
        {elsewhere ? "?" : letters.preview ? <span style={initialsLook(true, props.ink ?? theme.color.text)}>{letters.text}</span> : letters.text}
      </span>
    );
  }
  const { cx, cy, zoom } = image.crop;
  return (
    <span aria-hidden data-disabled-look={props.dim ? "readonly" : undefined} style={box}>
      <img
        src={assets.url(image.assetId, "thumb")}
        alt=""
        draggable={false}
        style={{
          width: "100%",
          height: "100%",
          objectFit: "cover",
          objectPosition: `${cx * 100}% ${cy * 100}%`,
          transform: zoom > 1 ? `scale(${Math.min(zoom, 4)})` : undefined,
          transformOrigin: `${cx * 100}% ${cy * 100}%`,
        }}
      />
    </span>
  );
}

/**
 * Condition chips: the condition's art on its color, as the map's chips and
 * the Token panel draw it (docs/design/design-v1-icons-2.md 4), never color alone,
 * with the full name for screen readers. Its face (`ChipFace`) is the
 * party bar's too. One hidden from players, which only the DM's view
 * holds, is dimmed with a dashed edge.
 */
export function Chips(props: { effects: readonly Effect[]; max?: number }) {
  const all = props.effects.map((effect) => ({
    ...effectChip(effect),
    effect,
    hidden: effect.hiddenFromPlayers === true,
  }));
  const shown = props.max !== undefined && all.length > props.max ? all.slice(0, props.max - 1) : all;
  const overflow = all.length - shown.length;
  if (all.length === 0) return null;
  return (
    <span style={{ display: "inline-flex", flexWrap: "wrap", gap: theme.space(1), fontVariantNumeric: "tabular-nums" }}>
      {shown.map((chip, i) => (
        <span
          key={i}
          role="img"
          aria-label={chip.hidden ? `${chip.label}, hidden from players` : chip.label}
          title={chip.hidden ? `${chip.label} (hidden from players)` : chip.label}
          style={{
            ...(chip.hidden ? { opacity: 0.6, outline: `${theme.line.border}px dashed ${theme.color.text}`, outlineOffset: 1 } : {}),
            minWidth: 20,
            height: 18,
            padding: `0 ${theme.space(0.5)}px`,
            borderRadius: theme.radius.xs,
            background: chip.color,
            color: theme.color.white,
            fontSize: theme.font.tiny,
            fontWeight: theme.weight.bold,
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <ChipFace effect={chip.effect} size={CHIP_ART} counts />
        </span>
      ))}
      {overflow > 0 ? (
        <span title={all.slice(shown.length).map((c) => c.label).join(", ")} style={{ fontSize: theme.font.tiny, color: theme.color.textMuted, alignSelf: "center" }}>
          +{overflow}
        </span>
      ) : null}
    </span>
  );
}

/** The health states in the tones of docs/design/design-v1-visual.md 2.3, the same colors as the Token panel's. */
const LABEL_TONES: Record<HpLabel, TagTone> = {
  Healthy: "success",
  Bloodied: "warning",
  Dying: "danger",
  Dead: "danger",
};

export function HpReadout(props: { hp: HpView }) {
  const { hp } = props;
  if (hp.kind === "none") return null;
  if (hp.kind === "label") {
    return <StateWord tone={LABEL_TONES[hp.label]}>{hp.label}</StateWord>;
  }
  if (hp.kind === "exact") {
    const low = isBloodied({ hp });
    return (
      <span style={{ color: hp.cur === 0 ? theme.color.dangerText : low ? theme.color.warning : theme.color.text, fontVariantNumeric: "tabular-nums" }}>
        {hp.cur}/{hp.max}
        {hp.temp > 0 ? <span style={{ color: theme.color.ally }}> +{hp.temp}</span> : null}
      </span>
    );
  }
  return (
    <span
      role="img"
      aria-label={`About ${Math.round(hp.fraction * 100)} percent health`}
      // Its two colors are all it shows, so forced colors, which would paint both alike, leave it as it is.
      style={{ display: "inline-block", width: 44, height: 6, borderRadius: theme.radius.xs, background: theme.color.border, overflow: "hidden", verticalAlign: "middle", forcedColorAdjust: "none" }}
    >
      <span
        style={{
          display: "block",
          width: `${hp.fraction * 100}%`,
          height: "100%",
          background: hp.fraction <= 0.5 ? theme.color.warning : theme.color.success,
        }}
      />
    </span>
  );
}

/** The small words of a row's options. */
export const OPTION_WORDS: CSSProperties = { fontSize: theme.font.small, color: theme.color.textMuted };

/** What an option is about, with its control at the line's end, or under the words where both don't fit. */
export function OptionLine(props: { says: ReactNode; children: ReactNode }) {
  return (
    <Line>
      <span style={{ ...OPTION_WORDS, flex: "1 1 120px", minWidth: 0 }}>{props.says}</span>
      {props.children}
    </Line>
  );
}

/** "Adv" or "Dis" next to a row, for whoever rolls that creature's initiative. */
export function RollBadge(props: { kind: "adv" | "dis" }) {
  const adv = props.kind === "adv";
  return (
    <StateWord tone={adv ? "success" : "danger"} title={adv ? "Rolls Initiative with Advantage" : "Rolls Initiative with Disadvantage"}>
      {adv ? "Adv" : "Dis"}
    </StateWord>
  );
}

/**
 * A row's second line as the row's description (docs/design/design-v1-combat-flow.md
 * 3.3): its items in order, with an unseen ", " between them, so a screen
 * reader hears "Armor Class 15, HP 7/7, Reaction used" after the row's name.
 * Absent items are left out, so no separator stands alone. The separators
 * are absolutely placed, so the line's flex gap is unchanged.
 */
export function DescribedItems(props: { items: readonly (ReactNode | null | false | undefined)[] }) {
  const present = props.items.filter((item) => item !== null && item !== false && item !== undefined);
  return (
    <>
      {present.map((item, i) => (
        <Fragment key={i}>
          {i > 0 ? <span style={VISUALLY_HIDDEN}>, </span> : null}
          {item}
        </Fragment>
      ))}
    </>
  );
}

/**
 * Items of a row's second line that wrap as one part, as AC with HP does:
 * where the line has no room for the part beside what comes before, the
 * whole part starts the next line, so no item stands alone there where two
 * fit, and a column of parts starts at one edge. It wraps inside itself
 * only where it alone is wider than the line. Its items keep the unseen
 * separators between them. Null when none is present, so the line's own
 * DescribedItems leaves it out with its separator.
 */
export function linePart(name: string, items: readonly (ReactNode | null | false | undefined)[]): ReactNode {
  if (!items.some((item) => item !== null && item !== false && item !== undefined)) return null;
  return (
    <span data-line-part={name} style={{ display: "inline-flex", flexWrap: "wrap", alignItems: "center", gap: theme.space(1), minWidth: 0, maxWidth: "100%" }}>
      <DescribedItems items={items} />
    </span>
  );
}

/**
 * What a row says of its creature in words, such as "Hidden · Readied ·
 * Reaction used", as one part of the line. They are one run of text, with
 * a dot after each but the last for the eye. It wraps between them, and
 * inside one only where that is wider than the line.
 */
export function wordsPart(name: string, words: readonly (ReactNode | null | false | undefined)[], style?: CSSProperties): ReactNode {
  const present = words.filter((word) => word !== null && word !== false && word !== undefined);
  if (present.length === 0) return null;
  return (
    <span key={name} data-line-part={name} style={{ minWidth: 0, maxWidth: "100%", overflowWrap: "anywhere", ...style }}>
      {present.map((word, i) => (
        <Fragment key={i}>
          {i > 0 ? " " : null}
          <span style={{ display: "inline-block", maxWidth: "100%" }}>
            {word}
            {i < present.length - 1 ? (
              <>
                <span style={VISUALLY_HIDDEN}>, </span>
                <span aria-hidden="true">{"\u00a0\u00b7"}</span>
              </>
            ) : null}
          </span>
        </Fragment>
      ))}
    </span>
  );
}

/** One of a row's words, in the color of its meaning. It has no outline, since only what takes a press has one. */
export function StateWord(props: { tone?: TagTone; title?: string; children: ReactNode }) {
  return (
    <span title={props.title} style={{ color: TAG_TONES[props.tone ?? "muted"].text, fontWeight: theme.weight.strong }}>
      {props.children}
    </span>
  );
}

/**
 * The HP readout for a row's description: "HP 7/7" to a screen reader, "7/7"
 * on screen. A row drawn dead adds an unseen ", Dead", since the line
 * through its name is all the screen shows of it (the Names contract, N8).
 * A readout that already is the Dead label says it once.
 */
export function DescribedHp(props: { hp: HpView; dead: boolean }) {
  if (props.hp.kind === "none") return null;
  const saysDead = props.hp.kind === "label" && props.hp.label === "Dead";
  return (
    <span>
      {props.hp.kind === "exact" ? <span style={VISUALLY_HIDDEN}>HP </span> : null}
      <HpReadout hp={props.hp} />
      {props.dead && !saysDead ? <span style={VISUALLY_HIDDEN}>, Dead</span> : null}
    </span>
  );
}

/**
 * A small spinner for ops that wait on the server: the shared one
 * (components/Loading.tsx), which follows reduced motion. It replaces the
 * thing it waits on in place, so it shows at once rather than after a delay.
 */
export function Spinner(props: { size?: number; label?: string }) {
  return <SharedSpinner size={props.size ?? theme.icon.sm} label={props.label ?? "Waiting for the server"} />;
}

/** How tall the turn strip's chip and the boxes of End turn and Next look. Their targets stay 44 px. */
export const TURN_PILL_PX = 36;

/**
 * The box of End turn and of Next, inside the target that takes the tap: a
 * Main's or an Act's look, lower than theirs, as the bar and the band leave
 * it. `side` is what it keeps beside its words.
 */
function turnBox(kind: "main" | "act", state: "rest" | "busy" | "off", side: number): { style: CSSProperties } & Record<string, unknown> {
  const { style, ...marks } = wear(kind, state);
  return {
    ...marks,
    style: {
      ...style,
      display: "inline-flex",
      alignItems: "center",
      boxSizing: "border-box",
      minWidth: 0,
      minHeight: 0,
      height: TURN_PILL_PX,
      paddingBlock: 0,
      paddingInline: side,
      borderRadius: theme.radius.sm,
      fontWeight: theme.weight.bold,
      whiteSpace: "nowrap",
      cursor: "inherit",
    },
  };
}

/** End turn's description and hover text, since players waited to press it after the DM's Next had already moved the turn. */
export const END_TURN_HINT = "The DM can also move the turn on.";

/**
 * A player's End turn, in the turn strip and on a phone's token bar: the
 * solid look of a Main, the height of the strip's chip, so it reads as part
 * of the turn UI rather than a card over the map. While a card asks this
 * player for a roll, a death save at the turn's start included, its Roll is
 * the one solid button in view, and End turn wears an Act's outline in the
 * same place and size. The box sits inside a
 * transparent 44 px target. While the op waits for the server it spins and takes no second
 * tap, at full strength so the spinner reads. `stack` puts its two words
 * on two lines, for the phone's turn band when its row is short of room
 * (band.ts bandFit), as the timer stacks "Time's up" over the time past.
 * On one line or two, the spinner stands in the words' place while it
 * waits: beside them it took the pill past the width the band gave it, off
 * the screen at 320 px at 130% and at 360 px at 115%. The words stay,
 * unseen, so the pill keeps its width and the button its name.
 */
export function EndTurnPill(props: { waiting: boolean; stack?: boolean; onClick(press: MouseEvent): void }) {
  const keys = useKeyHint("turn");
  const hintId = useId();
  const second = useAskedFirst();
  const box = turnBox(second ? "act" : "main", props.waiting ? "busy" : "rest", (props.stack ? theme.space(2.5) : theme.space(4)) - theme.line.border);
  const button = (
    <button
      // It comes up as the turn does, where a finger may be on its way to the tracker.
      ref={rises}
      type="button"
      // N's key in the hover title only: the phone band's pill has no room for more words.
      title={keys ? `${withKey("End turn", keys)}. ${END_TURN_HINT}` : END_TURN_HINT}
      aria-describedby={hintId}
      data-rvtt-action="end-turn"
      // Its ring hugs the pill rather than the 44 px target, whose ring would fall past the phone band's foot onto the map.
      {...PILL_FOCUS}
      aria-keyshortcuts={keys?.aria}
      onClick={props.onClick}
      disabled={props.waiting}
      aria-busy={props.waiting ? true : undefined}
      style={{
        // Positioned, so it stays above the phone band's own full-size tap target, which opens the tracker.
        position: "relative",
        flex: "none",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        minWidth: theme.touch,
        minHeight: theme.touch,
        padding: 0,
        border: "none",
        borderRadius: theme.radius.sm,
        background: "transparent",
        fontFamily: theme.font.body,
        cursor: props.waiting ? "default" : "pointer",
      }}
    >
      <span data-pill="" {...box}>
        <span style={{ position: "relative", display: "grid", placeItems: "center" }}>
          {/* Before the words, so the button's name reads "Ending your turn End turn" while it waits. */}
          {props.waiting ? (
            <span style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center" }}>
              <Spinner label="Ending your turn" />
            </span>
          ) : null}
          {/* One text node either way, so the button's name stays "End turn". */}
          <span style={{ opacity: props.waiting ? 0 : 1, ...(props.stack ? { width: "min-content", whiteSpace: "normal", textAlign: "center", lineHeight: 1.05 } : null) }}>
            End turn
          </span>
        </span>
      </span>
    </button>
  );
  return (
    <>
      {button}
      {/* Beside the button, not in it, so its own text stays "End turn". */}
      <span id={hintId} hidden>
        {END_TURN_HINT}
      </span>
    </>
  );
}

/**
 * The DM's Next on the turn chip and the phone's band
 * (docs/design/design-v1-qol.md 4, C3): "Next", or "Start" before the first
 * turn. It is an Act where the tracker's own Next, the solid one, can stand
 * beside it, and `solid` where nothing else on the screen moves the turn. It
 * sends what N and the tracker's Next send, never predicted. `busy` from the moment a turn change waits for
 * its answer: `aria-busy`, and a tap does nothing, while the pill keeps its
 * focus and its look, as the house busy button does. `spinner` once the
 * wait shows, after the shared delay for a change sent elsewhere. As in
 * EndTurnPill the spinner stands in the words' place and the words stay,
 * unseen, so the pill keeps its width.
 */
export function NextPill(props: { busy: boolean; spinner: boolean; start: boolean; solid?: boolean; disabled?: boolean; onClick(press: MouseEvent): void }) {
  const keys = useKeyHint("turn");
  const word = props.start ? "Start" : "Next";
  const off = props.disabled === true && !props.busy;
  const box = turnBox(props.solid ? "main" : "act", off && !props.spinner ? "off" : props.spinner ? "busy" : "rest", theme.space(3.5));
  return (
    <button
      type="button"
      title={keys ? withKey(props.start ? "Start" : "Next turn", keys) : undefined}
      aria-label={props.start ? "Start" : "Next turn"}
      // One action with the tracker's button, so a check of control names counts the two as one.
      data-rvtt-action="turn"
      aria-keyshortcuts={keys?.aria}
      // Its ring hugs the pill, as End turn's does.
      {...PILL_FOCUS}
      onClick={(e) => {
        if (!props.busy) props.onClick(e);
      }}
      disabled={off}
      aria-busy={props.busy ? true : undefined}
      style={{
        // Positioned, so it stays above the phone band's own full-size tap target, which opens the tracker.
        position: "relative",
        flex: "none",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        minWidth: theme.touch,
        minHeight: theme.touch,
        padding: 0,
        border: "none",
        borderRadius: theme.radius.sm,
        background: "transparent",
        fontFamily: theme.font.body,
        cursor: props.busy || props.disabled ? "default" : "pointer",
      }}
    >
      <span data-pill="" {...box}>
        <span style={{ position: "relative", display: "grid", placeItems: "center" }}>
          {props.spinner ? (
            <span style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center" }}>
              <Spinner label="Moving to the next turn" />
            </span>
          ) : null}
          <span aria-hidden style={{ opacity: props.spinner ? 0 : 1 }}>{word}</span>
        </span>
      </span>
    </button>
  );
}

/**
 * The turn timer's clock: quiet while time is left, amber in the last
 * seconds, red once it runs out, then counting the time past it. Words go
 * with the color, so the state never rests on color alone.
 *
 * `stack` puts the time past it under "Time's up", for the phone's turn
 * band: on one line it is the widest thing in a row that also holds the
 * picture, the name, "Your turn" and End Turn, and at a large interface
 * size on a narrow phone it pushed End Turn off the screen.
 *
 * `short` drops "Time's up" once time has run out and keeps the time past
 * it in the danger color ("+1:25"), the top bar's last step but one on a
 * cramped bar (docs/design/design-v1-qol.md 4, The give-way, step 12). Its name still says time
 * is up.
 */
export function TimerClock(props: { state: TimerState; size?: number; stack?: boolean; icon?: boolean; short?: boolean }) {
  const { state } = props;
  const color = state.over ? theme.color.dangerText : state.warning ? theme.color.warning : theme.color.textMuted;
  const text = clockText(state);
  const past = state.over && state.left < 0;
  const style: CSSProperties = { flex: "none", color, fontSize: props.size ?? theme.font.small, fontWeight: theme.weight.bold, fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" };
  const label = state.over ? `Turn time is up, ${text} over` : `${text} left this turn`;
  if (props.short && state.over) {
    return (
      <span role="timer" aria-label={label} style={style}>
        {text}
      </span>
    );
  }
  if (props.stack && past) {
    return (
      <span role="timer" aria-label={label} style={{ ...style, display: "grid", justifyItems: "end", lineHeight: theme.leading.tight }}>
        <span>Time's up</span>
        <span>{text}</span>
      </span>
    );
  }
  return (
    <span role="timer" aria-label={label} style={props.icon ? { ...style, display: "inline-flex", alignItems: "center", gap: theme.space(1), verticalAlign: "bottom" } : style}>
      {/* Where the room has the clock read alone, such as the tracker's round header: a timer at the text's size, so the line keeps its height (docs/design/design-v1-icons-2.md 4). */}
      {props.icon ? <Icon name="timer" size={props.size ?? theme.font.small} /> : null}
      {state.over ? `Time's up${past ? ` ${text}` : ""}` : text}
    </span>
  );
}
