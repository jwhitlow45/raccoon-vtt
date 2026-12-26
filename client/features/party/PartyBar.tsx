import { useMemo, useState, type CSSProperties, type MouseEvent } from "react";
import { AcBadge } from "../../components/AcBadge.tsx";
import { CHIP_CLASS, CHIP_TARGET } from "../../components/barChip.ts";
import { Act } from "../../components/kinds/index.ts";
import { wear } from "../../components/kinds/look.ts";
import { SIGNS } from "../../components/kinds/signs.ts";
import { Empty } from "../../components/Empty.tsx";
import { Pill, PILL_FOCUS, PILL_HEIGHT, PILL_HOST } from "../../components/HeaderRow.tsx";
import { Icon } from "../../components/Icon.tsx";
import { ScrollStrip } from "../../components/ScrollStrip.tsx";
import { VISUALLY_HIDDEN } from "../../lib/a11y.ts";
import { theme } from "../../lib/theme.ts";
import { footprint } from "../../lib/scene.ts";
import { ChipFace } from "../tokens/EffectIcon.tsx";
import { effectChip } from "../../lib/tokenView.ts";
import { useRoomScope } from "../../state/scope.ts";
import { useRoomActions, useRoomUi, useRoomView } from "../../state/view.ts";
import { layoutSize, screenHeight } from "../device/layout.ts";
import { uiScale } from "../device/settings.ts";
import { Portrait } from "../encounter/parts.tsx";
import { requestPan } from "../encounter/pan.ts";
import { howStarted } from "../placing/start.ts";
import { openAsk } from "../rolls/open.ts";
import { startPlacing } from "../tokens/placement.ts";
import { hpLine, lifeWord, partyEntries, type PartyEntry } from "./party.ts";

const LABEL_COLOR: Record<PartyEntry["label"], string> = {
  Healthy: theme.color.success,
  Bloodied: theme.color.warning,
  Dying: theme.color.danger,
  Dead: theme.color.textMuted,
};

// `danger` is for outlines, stripes and fills. As small words it is too weak on a light page, so the folded pill's words take `dangerText`.
const LABEL_TEXT: Record<PartyEntry["label"], string> = { ...LABEL_COLOR, Dying: theme.color.dangerText };

const FOLD_KEY = "rvtt.partyFolded";

/** Its name. The button also wears three dots, since it opens a form, and they are not said. */
const ASK = "Ask the party";

/**
 * The fold this device stored. With none, a short layout's side panel
 * starts folded (docs/design/design-v1-layout-hierarchy.md 4.1), where the whole
 * bar left the open panel almost no body.
 */
function readFolded(short: boolean): boolean {
  try {
    const stored = localStorage.getItem(FOLD_KEY);
    return stored === null ? short : stored === "1";
  } catch {
    return short;
  }
}

function storeFolded(folded: boolean): void {
  try {
    localStorage.setItem(FOLD_KEY, folded ? "1" : "0");
  } catch {
    // Private mode or storage full: the fold lasts until the page closes.
  }
}

/**
 * The party bar (docs/design/design-v1-dm-tools.md 3.4): each party member's
 * portrait, name, HP with temporary HP and a thin bar by its label, AC on a
 * shield, Passive Perception as "PP 13", up to three condition chips, and
 * Dying, Stable or Dead in place of the bar. A tap frames the character's
 * token on the scene in view and opens its action bar, and one with no
 * token there has Place here (D-261222-388). "Ask the party" opens Request
 * a roll for the ones players play.
 *
 * `dock` is its place at the top of the side panel from 900 px up, where
 * it folds to one line (docs/design/design-v1-side-headers.md): Party, the names
 * and HP in a strip that scrolls sideways, and Ask, so the folded bar
 * takes one header row. On a phone it is the Party panel, and `onLeave`
 * closes that sheet before the map moves.
 */
export function PartyBar(props: { dock?: boolean; short?: boolean; onLeave?(): void }) {
  const ui = useRoomUi();
  const actions = useRoomActions();
  const scope = useRoomScope();
  const members = useRoomView((s) => s.view?.members);
  const characters = useRoomView((s) => s.view?.characters);
  const tokens = useRoomView((s) => s.view?.tokens);
  const scenes = useRoomView((s) => s.view?.scenes);
  const sceneId = useRoomView((s) => s.sceneId);
  const [folded, setFolded] = useState(() => (props.dock ? readFolded(props.short ?? false) : false));
  const entries = useMemo(
    () => (members && characters && tokens && scenes ? partyEntries({ members, characters, tokens, scenes }, sceneId) : []),
    [members, characters, tokens, scenes, sceneId],
  );

  const frame = (entry: PartyEntry) => {
    const id = entry.tokenId ?? entry.floor?.tokenId;
    const token = id ? tokens?.[id] : undefined;
    if (!token) return;
    props.onLeave?.();
    // A member on another floor: that floor shows first, and the camera keeps its place unless they are hidden there, since floors line up square for square (docs/design/design-v1-floors.md 7.3).
    if (token.sceneId !== sceneId) actions.showFloor(token.sceneId, [token.id]);
    ui.tap(token.id);
    requestPan(scope, { sceneId: token.sceneId, how: "showIfHidden", tokenId: token.id, by: "hand" });
  };
  const place = ({ character }: PartyEntry, e: MouseEvent) => {
    // Read before the sheet that holds the button closes.
    const how = howStarted(e);
    props.onLeave?.();
    startPlacing(scope, ui, { kind: "character", characterId: character.id, name: character.name }, how);
  };
  const ask = () => {
    props.onLeave?.();
    openAsk(scope, { kind: "party" });
  };
  const toggle = () => {
    setFolded((f) => {
      storeFolded(!f);
      return !f;
    });
  };

  if (entries.length === 0) {
    return props.dock ? null : <Empty>No one is in the party yet. Characters players play, and ones you put in the party, show here.</Empty>;
  }

  const { style: headingLook, ...marks } = wear("openLine");
  const heading = props.dock ? (
    <button type="button" {...marks} onClick={toggle} aria-expanded={!folded} style={{ ...headingLook, ...HEADING, flex: folded ? "none" : 1 }}>
      Party
      <Icon name={folded ? SIGNS.opens : SIGNS.opened} size="sm" style={{ color: theme.color.textMuted }} />
    </button>
  ) : null;

  // Folded, one line: the names scroll sideways between Party and Ask, which is "Ask…" there for the room, its name still whole.
  if (props.dock && folded) {
    return (
      <section aria-label="Party" style={{ display: "flex", alignItems: "center", gap: theme.space(1), minHeight: theme.touch }}>
        {heading}
        <ScrollStrip edge={4} style={{ flex: 1 }}>
          <FoldedParty entries={entries} onFrame={frame} />
        </ScrollStrip>
        <AskPill words="Ask…" title={ASK} onClick={ask} />
      </section>
    );
  }

  // As the Party panel it stands in a sheet whose own region is named Party, so it is no second region of that name inside the first.
  const Frame = props.dock ? "section" : "div";
  return (
    <Frame aria-label={props.dock ? "Party" : undefined} style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(1) }}>
      <div style={{ display: "flex", alignItems: "center", gap: theme.space(1), minHeight: theme.touch }}>
        {heading ?? <span style={{ flex: 1 }} />}
        {props.dock ? (
          <AskPill words={`${ASK}…`} onClick={ask} />
        ) : (
          <Act aria-label={ASK} onClick={ask}>
            {`${ASK}…`}
          </Act>
        )}
      </div>
      {/* One column no wider than the bar, so a long name ends in an ellipsis rather than pushing every row's HP past the edge. */}
      <ul style={{ listStyle: "none", margin: 0, padding: props.dock ? `0 0 ${theme.space(2)}px` : 0, display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(0.5), maxHeight: props.dock ? screenHeight(40) : undefined, overflowY: props.dock ? "auto" : undefined }}>
        {entries.map((e) => (
          <li key={e.character.id}>
            <Entry entry={e} onFrame={() => frame(e)} onPlace={sceneId === null ? undefined : (click) => place(e, click)} />
          </li>
        ))}
      </ul>
    </Frame>
  );
}

/** Ask on the party line: an Act as low as the party's own pills beside it, in a target of full height. */
function AskPill(props: { words: string; title?: string; onClick(): void }) {
  const { style, ...marks } = wear("act");
  return (
    <button type="button" aria-label={ASK} title={props.title} onClick={props.onClick} className={CHIP_CLASS} {...PILL_FOCUS} style={{ ...CHIP_TARGET, minWidth: theme.touch }}>
      <span data-pill="" {...marks} style={{ ...style, ...ASK_BOX }}>
        {props.words}
      </span>
    </button>
  );
}

/**
 * The folded bar: one line of names and HP, which the party line scrolls
 * sideways (components/ScrollStrip.tsx). Each pill is a button in a
 * `listitem` of its own. With `role="listitem"` on the button itself, a
 * screen reader heard a list item and never a button to press.
 *
 * A character with no token on this scene keeps a button that does
 * nothing (`aria-disabled`), not a disabled one, so Tab still reaches it
 * and the strip scrolls it into view: every name in the line can be read
 * by keyboard. A long name ends in an ellipsis, whole in its name.
 */
export function FoldedParty(props: { entries: readonly PartyEntry[]; onFrame(entry: PartyEntry): void }) {
  return (
    <div role="list" style={{ flex: "none", display: "flex", gap: theme.space(1), whiteSpace: "nowrap" }}>
      {props.entries.map((e) => (
        <div key={e.character.id} role="listitem" style={{ flex: "none", display: "flex" }}>
          <button
            type="button"
            aria-disabled={onMap(e) ? undefined : true}
            onClick={() => {
              if (onMap(e)) props.onFrame(e);
            }}
            aria-label={`${e.character.name}, HP ${hpLine(e.hp)}${whereSaid(e)}`}
            title={e.character.name}
            {...PILL_FOCUS}
            style={{ ...pill, cursor: onMap(e) ? "pointer" : "default" }}
          >
            <strong style={{ maxWidth: CHIP_NAME_MAX, overflow: "hidden", textOverflow: "ellipsis", color: onMap(e) ? theme.color.text : theme.color.textDisabled }}>{e.character.name}</strong>
            <span data-disabled-look="readonly" style={{ color: LABEL_TEXT[e.label], fontVariantNumeric: "tabular-nums" }}>{lifeWord(e.life) ?? hpLine(e.hp)}</span>
            <Pill look={{ background: theme.color.surfaceRaised, border: `${theme.line.border}px solid ${theme.color.border}` }} />
          </button>
        </div>
      ))}
    </div>
  );
}

/** A chip's name past this many px ends in an ellipsis: "Seraphina N…", so the longest chip still stands clear of the line's fades at both ends. */
const CHIP_NAME_MAX = 84;

/** Whether a tap has a token to frame: on the floor in view, or on another floor of its scene, which the tap shows first. */
function onMap(entry: PartyEntry): boolean {
  return entry.tokenId !== null || entry.floor !== null;
}

/** The end of an entry's name for a screen reader: what a tap does, or why it does nothing. */
function whereSaid(entry: PartyEntry): string {
  if (entry.tokenId !== null) return ". Show it on the map";
  return entry.floor !== null ? `, on ${entry.floor.name}. Show it on the map` : ", not on this scene";
}

/** One member's row. With no token on this scene its button is off, and `onPlace` stands under it in the same box. */
export function Entry(props: { entry: PartyEntry; onFrame(): void; onPlace?(e: MouseEvent): void }) {
  const { entry } = props;
  const life = lifeWord(entry.life);
  const color = LABEL_COLOR[entry.label];
  const here = onMap(entry);
  const ac = entry.shield;
  const row = (
    <button
      type="button"
      onClick={props.onFrame}
      disabled={!here}
      aria-label={`${entry.character.name}: HP ${hpLine(entry.hp)}${life ? `, ${life}` : ""}${ac !== null ? `, AC ${ac}` : ""}, Passive Perception ${entry.passivePerception}${whereSaid(entry)}`}
      style={{
        display: "flex",
        alignItems: "center",
        gap: theme.space(2),
        width: "100%",
        // Off this scene the box around it has the padding above and below, and there is nothing to tap.
        minHeight: here ? theme.touch : undefined,
        padding: `${here ? theme.space(1) : 0}px ${theme.space(2)}px`,
        borderRadius: theme.radius.sm,
        border: "none",
        background: theme.color.surfaceRaised,
        // A character off this scene has nothing to show on the map, so the row reads as off, not as a live button (D-261101-302). The words that show state keep their colors and say so with a readonly mark, which the sweep's disabled-look check reads (D-261101-344).
        color: here ? theme.color.text : theme.color.textDisabled,
        fontFamily: theme.font.body,
        textAlign: "left",
        cursor: here ? "pointer" : "default",
      }}
    >
      <Portrait entry={{ characterId: entry.character.id }} size={PORTRAIT} dim={entry.life === "dead"} ink={here ? undefined : theme.color.textDisabled} />
      {/* One column no wider than the row, so a long name ends in an ellipsis and its HP stays in view. */}
      <span style={{ flex: 1, minWidth: 0, display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(0.5) }}>
        <span style={{ display: "flex", alignItems: "baseline", gap: theme.space(2) }}>
          <strong style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontSize: theme.font.body14 }}>{entry.character.name}</strong>
          <span style={{ fontSize: theme.font.small, fontVariantNumeric: "tabular-nums" }}>
            {entry.hp.cur}/{entry.hp.max}
            {entry.hp.temp > 0 ? <span data-disabled-look="readonly" style={{ color: theme.color.ally }}> +{entry.hp.temp}</span> : null}
          </span>
        </span>
        {life ? (
          <span data-disabled-look="readonly" style={{ fontSize: theme.font.small, fontWeight: theme.weight.bold, color: entry.life === "stable" ? theme.color.warning : entry.life === "dead" ? theme.color.textMuted : theme.color.dangerText }}>{life}</span>
        ) : (
          <span aria-hidden style={{ height: 4, borderRadius: theme.radius.xs, background: theme.color.border, overflow: "hidden" }}>
            <span style={{ display: "block", width: `${Math.round(entry.fraction * 100)}%`, height: "100%", background: color }} />
          </span>
        )}
        <span style={{ display: "flex", alignItems: "center", gap: theme.space(2), fontSize: theme.font.small, color: here ? theme.color.textMuted : theme.color.textDisabled }}>
          {/* Both say what they are on screen, not in a tooltip a touch screen never shows (docs/design/design-v1-layout-hierarchy.md M9). */}
          {ac !== null ? <AcBadge ac={ac} size="sm" readonly /> : null}
          <span style={{ position: "relative", whiteSpace: "nowrap" }}>
            <span aria-hidden>
              PP <span style={{ color: here ? theme.color.text : theme.color.textDisabled, fontVariantNumeric: "tabular-nums" }}>{entry.passivePerception}</span>
            </span>
            <span style={VISUALLY_HIDDEN}>Passive Perception {entry.passivePerception}</span>
          </span>
          <span style={{ flex: 1 }} />
          {entry.chips.map((effect) => {
            const chip = effectChip(effect);
            return (
              <span
                key={effect.id}
                title={chip.label}
                aria-hidden
                data-disabled-look="readonly"
                style={{
                  minWidth: 20,
                  height: 18,
                  padding: "0 3px",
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
                {/* The tracker's chip face with no counter, as before (docs/design/design-v1-icons-2.md 4): exhaustion keeps "E2". */}
                <ChipFace effect={effect} size={14} />
              </span>
            );
          })}
          {entry.more > 0 ? <span>+{entry.more}</span> : null}
        </span>
        {entry.floor !== null ? <span style={{ fontSize: theme.font.small, color: theme.color.textMuted }}>On {entry.floor.name}</span> : null}
      </span>
    </button>
  );
  if (here) return row;
  return (
    <div style={{ padding: `${theme.space(1)}px 0`, borderRadius: theme.radius.sm, background: theme.color.surfaceRaised }}>
      {row}
      {/* In line with the name above, and the button goes under the words where they do not fit side by side. */}
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: `0 ${theme.space(2)}px`, padding: `${theme.space(1)}px ${theme.space(2)}px 0 ${theme.space(4) + PORTRAIT}px` }}>
        {/* Words to read and no part of the button that is off, so they keep the contrast of other small words. */}
        <span style={{ fontSize: theme.font.small, color: theme.color.textMuted }}>Not on this scene</span>
        {props.onPlace ? (
          <Act aria-label={`Place ${entry.character.name} here`} onClick={props.onPlace}>
            Place here
          </Act>
        ) : null}
      </div>
    </div>
  );
}

/** A row's portrait, in px, which the line under an off-scene row starts beside. */
const PORTRAIT = 36;

/** The "Party" heading as an OpenLine drawn by hand: as high as the header's other targets, and its arrow beside the word, since at the line's end it would stand by Ask and seem to be Ask's. */
const HEADING: CSSProperties = { minHeight: theme.touch, display: "flex", alignItems: "center", gap: theme.space(1), textAlign: "start" };

const ASK_BOX: CSSProperties = { flex: 1, display: "flex", alignItems: "center", justifyContent: "center", boxSizing: "border-box", height: PILL_HEIGHT, minHeight: 0, paddingBlock: 0, paddingInline: theme.space(3) - theme.line.border, whiteSpace: "nowrap" };

/** A party chip: a 44 px target with its shape on a pill (components/HeaderRow.tsx). */
const pill: CSSProperties = {
  ...PILL_HOST,
  flex: "none",
  display: "inline-flex",
  alignItems: "center",
  gap: theme.space(1),
  minHeight: theme.touch,
  padding: `0 ${theme.space(2)}px`,
  border: "none",
  background: "transparent",
  color: theme.color.text,
  fontSize: theme.font.small,
  fontFamily: theme.font.body,
};
