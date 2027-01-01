import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { ImageRef } from "#shared/model.ts";
import { useDraft } from "../../components/DraftField.tsx";
import { fieldStyle } from "../../components/Field.tsx";
import { Icon, type IconName } from "../../components/Icon.tsx";
import { Line } from "../../components/kinds/index.ts";
import { Help } from "../../components/Panel.tsx";
import { Tag, TAGS_GAP } from "../../components/Tag.tsx";
import { useTooltip, type TipAnchor } from "../../components/Tooltip.tsx";
import { VISUALLY_HIDDEN } from "../../lib/a11y.ts";
import { isComposing } from "../../lib/composing.ts";
import { holdKey } from "../../lib/heldKey.ts";
import { followTyping } from "../../lib/keyboardInset.ts";
import { SAVED_VALUE_ATTR } from "../../lib/sheetSwipe.ts";
import { theme } from "../../lib/theme.ts";
import type { Initials } from "../../lib/tokenView.ts";
import { ImagePreview } from "../images/IconDisk.tsx";
import type { KindLine } from "./creatureKind.ts";

/**
 * A tag with the icon its state wears elsewhere, such as the tracker's
 * Hidden (docs/design/design-v1-icons-2.md 5). Where its words are shorter than
 * its meaning, `title` is the whole as its tooltip, and `spoken` the rest
 * of it, read after the words by a screen reader, which may not read a
 * title (D-261024-46).
 */
export type HeaderTag = { text: string; icon: IconName; title?: string; spoken?: string };

/**
 * Renaming the creature from its name, for a viewer who may. `value` is the
 * stored name, which the shown one may add to, as "Goblin (3)" does to
 * "Goblin". `onRename` gets a name that is not empty and not `value`.
 * `note` stands under the field while it is open.
 */
export type HeaderRename = { value: string; label: "Character name" | "Token name"; note?: string | null; onRename(name: string): void };

/** A character's page's name, found by the focus that lands there. */
export const CREATURE_HEADING = "[data-creature-heading]";

/** The header's picture across. A footprint taller than it is wide draws it taller (ImagePreview). */
const PICTURE_PX = 48;

/** A creature's picture as its header draws it: the image or initials, in its shape, ringed in its disposition's color. */
export type CreaturePicture = {
  image: ImageRef | null | undefined;
  shape: "circle" | "square";
  aspect: number;
  ring: string;
  initials: Initials;
};

/**
 * The top of a creature's details (docs/design/design-v1-look-pass.md 2.11): its
 * picture at 48 px beside its name, whole and wrapping, then the kind line,
 * which says what it is and its size (creatureKind.ts), its tags, a
 * control that belongs with them (`afterTags`, a rider's Controlled or
 * Independent), and the quick numbers as `children`. The token panel opens with it, so a token's
 * details and a character's read alike.
 *
 * What the DM or a player can do from the header of a character's page
 * (panelOrder.ts headerActions: Place a token) takes one row under it all,
 * from the picture's edge, which is the panel's, so the numbers keep their
 * place under the kind line
 * (docs/design/design-v1-design-pass.md 4.3). No actions, no row and no gap.
 *
 * A companion's picture carries its character's portrait (`badge`) as a
 * 20 px disk at its lower right, so the tie reads before the words (3.3).
 * The pictures are decoration: the name and the kind line say who it is,
 * and changing the picture is the Image group's.
 *
 * The lines beside the picture center on it, so the header is no taller
 * than they are and what follows stands higher.
 */
export function CreatureHeader(props: {
  picture: CreaturePicture;
  badge?: Omit<CreaturePicture, "shape" | "aspect" | "ring"> | null;
  name: string;
  /** What a screen reader says for the name, where the shown text reads badly aloud ("Goblin (3)"). */
  spokenName?: string;
  /**
   * The title over the header says the name already, so it stands here for
   * a screen reader and for focus alone.
   */
  nameAbove?: boolean;
  /** Where given, the name is a button that turns into a field (RenamableName). */
  rename?: HeaderRename | null;
  /** The creature's state in a word, "Bloodied", at the end of the first line shown (HpSection.tsx LifeTag). Null while Hit Points show it themselves. */
  state?: ReactNode;
  /** A help line under the name, such as what a DM's bracketed number means. */
  nameHelp?: string | null;
  line: KindLine;
  /** Opens the companion's character's page, for a viewer who may open it. Without it "Companion of Thorn" is text. */
  onCompanionOf?: (() => void) | null;
  /** The name takes focus from script, as a character's page's heading does after a delete it refused (CREATURE_HEADING). */
  focusable?: boolean;
  tags: readonly (string | HeaderTag)[];
  afterTags?: ReactNode;
  children?: ReactNode;
  /** The actions row's controls, each keyed. Pass only what draws, so an empty list draws no row (headerActions). */
  actions?: readonly ReactNode[];
}) {
  const { picture, badge, line } = props;
  const actions = props.actions ?? [];
  const renameTip = useTooltip("Rename");
  const [renaming, setRenaming] = useState(false);
  const noteId = useId();
  // A viewer who may no longer rename has no field, and one who may again starts from the name.
  if (renaming && !props.rename) setRenaming(false);
  const note = (renaming && props.rename?.note) || null;
  return (
    // The picture beside the name, then one column no wider than the panel, so a tag too long for it is cut rather than widening the column.
    <div data-creature-header="" style={{ display: "grid", gridTemplateColumns: "auto minmax(0, 1fr)", columnGap: theme.space(3), rowGap: theme.space(3), alignItems: "center", paddingTop: theme.space(2), paddingBottom: theme.space(4) }}>
      <span aria-hidden style={{ position: "relative", display: "flex" }}>
        <ImagePreview image={picture.image} shape={picture.shape} aspect={picture.aspect} width={PICTURE_PX} ring={picture.ring} initials={picture.initials} />
        {badge ? (
          // Within the picture's box, so nothing runs past the panel's edge. A ring of the panel's own surface parts the badge from the picture under it.
          <span style={{ position: "absolute", right: 0, bottom: 0, display: "flex", borderRadius: theme.radius.round, outline: `${theme.line.strong}px solid ${theme.color.surface}` }}>
            <ImagePreview image={badge.image} shape="circle" aspect={1} width={20} initials={badge.initials} />
          </span>
        ) : null}
      </span>
      <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(1) }}>
        <FirstLine state={props.state} line={renaming ? theme.touch : theme.font.heading * theme.leading.tight} least={renaming ? NAME_FIELD_LEAST : undefined} on={!props.nameAbove}>
          <h3
            {...(props.focusable ? { tabIndex: -1, "data-creature-heading": "" } : {})}
            style={props.nameAbove ? VISUALLY_HIDDEN : { margin: 0, fontSize: theme.font.heading, fontWeight: theme.weight.bold, lineHeight: theme.leading.tight, overflowWrap: "break-word" }}
          >
            {props.rename ? (
              <RenamableName name={props.name} spoken={props.spokenName ?? props.name} rename={props.rename} noteId={note !== null ? noteId : undefined} editing={renaming} setEditing={setRenaming} anchor={renameTip.anchor()} />
            ) : props.spokenName !== undefined && props.spokenName !== props.name ? (
              <>
                <span aria-hidden>{props.name}</span>
                <span style={VISUALLY_HIDDEN}>{props.spokenName}</span>
              </>
            ) : (
              props.name
            )}
          </h3>
        </FirstLine>
        {/* Outside the heading, whose words are the name alone. */}
        {props.rename ? renameTip.tip : null}
        {note !== null ? (
          <Help id={noteId} style={{ overflowWrap: "anywhere" }}>
            {note}
          </Help>
        ) : null}
        {props.nameHelp ? (
          <p data-name-help="" style={{ margin: 0, color: theme.color.textMuted, fontSize: theme.font.small, lineHeight: theme.leading.body, overflowWrap: "anywhere" }}>
            {props.nameHelp}
          </p>
        ) : null}
        {/* A companion's character's name may be one unbroken word as long as a name may be, so a word too long for the line breaks. */}
        <FirstLine state={props.state} line={theme.font.small * theme.leading.body} on={props.nameAbove === true}>
          <p data-kind-line="" style={{ margin: 0, color: theme.color.textMuted, fontSize: theme.font.small, lineHeight: theme.leading.body, overflowWrap: "break-word" }}>
            {/* "Companion of Thorn" is always its own element with exactly those words, which the tracker's row repeats. */}
            {line.companionOf === undefined ? line.kind : props.onCompanionOf ? <CompanionOfLink onClick={props.onCompanionOf}>{line.kind}</CompanionOfLink> : <span>{line.kind}</span>}
            {" · "}
            <Unbroken>{line.size}</Unbroken>
          </p>
        </FirstLine>
        {props.tags.length > 0 ? (
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", columnGap: TAGS_GAP, rowGap: theme.space(1) }}>
            {props.tags.map((tag) =>
              typeof tag === "string" ? (
                <Tag key={tag} cut="100%">
                  {tag}
                </Tag>
              ) : (
                <Tag key={tag.text} cut="100%" icon={tag.icon} {...(tag.title ? { title: tag.title } : null)}>
                  {/* Words alone stay a string, which the tag takes as its tooltip where it cuts them. */}
                  {tag.spoken ? (
                    <>
                      {tag.text}
                      <span style={VISUALLY_HIDDEN}> {tag.spoken}</span>
                    </>
                  ) : (
                    tag.text
                  )}
                </Tag>
              ),
            )}
          </div>
        ) : null}
        {props.afterTags}
        {props.children}
      </div>
      {actions.length > 0 ? (
        // Across both columns, wrapping where a phone cannot hold them side by side.
        <div data-header-actions="" style={{ gridColumn: "1 / -1", minWidth: 0 }}>
          <Line dense>{actions}</Line>
        </div>
      ) : null}
    </div>
  );
}

/** What the field a name is typed in keeps beside the state: about eight letters. */
const NAME_FIELD_LEAST = "min(100%, 8em)";

/**
 * The header's first line shown (`on`), with the creature's state at its
 * end. The words, `line` px tall, wrap in what is left, and the state stays
 * beside their first line, or beside the field the name is typed in. Where
 * the longest word would not fit beside it, the state goes under the words,
 * so none breaks for its sake. The words' box asks for its longest word
 * alone (`min-content`), which `overflow-wrap: break-word` leaves whole in
 * that sum and `anywhere` would not.
 */
function FirstLine(props: { state: ReactNode; line: number; least?: string; on: boolean; children: ReactNode }) {
  if (!props.on) return props.children;
  return (
    <div style={{ display: "flex", flexWrap: "wrap", alignItems: "flex-start", columnGap: theme.space(2) }}>
      <div style={{ flex: "1 1 auto", width: "min-content", minWidth: props.least ?? 0 }}>{props.children}</div>
      {props.state ? <span style={{ display: "flex", alignItems: "center", height: props.line }}>{props.state}</span> : null}
    </div>
  );
}

/** How far a press on a line of text `line` px tall reaches above and below it, to the touch size. */
const reachOf = (line: number) => (theme.touch - line) / 2;

/** The pencil after the name, and the room the name keeps for it at the end of its line. */
const PENCIL_PX = 16;
const PENCIL_ROOM = PENCIL_PX + 6;

/**
 * The name as the control that renames it: a button with a pencil after its
 * last word, which a press swaps for a field in the same place. The heading
 * around both stays, so focus sent to it from elsewhere still lands. Enter
 * and Escape give focus back to the name. A tap elsewhere keeps the focus
 * where it went. The header holds `editing`, since the field is taller than
 * the name and a note may stand under it.
 */
function RenamableName(props: { name: string; spoken: string; rename: HeaderRename; noteId: string | undefined; editing: boolean; setEditing(editing: boolean): void; anchor: TipAnchor }) {
  const id = useId();
  const { editing, setEditing } = props;
  const button = useRef<HTMLButtonElement>(null);
  const toButton = useRef(false);
  useLayoutEffect(() => {
    if (editing || !toButton.current) return;
    toButton.current = false;
    button.current?.focus({ preventScroll: true });
  }, [editing]);
  if (editing) {
    return (
      <NameField
        rename={props.rename}
        noteId={props.noteId}
        home={id}
        onLeave={(byKey) => {
          toButton.current = byKey;
          setEditing(false);
        }}
      />
    );
  }
  const reach = reachOf(theme.font.heading * theme.leading.tight);
  return (
    <button
      ref={button}
      id={id}
      type="button"
      aria-label={`${props.spoken}, rename`}
      {...props.anchor}
      onClick={() => setEditing(true)}
      onKeyDown={(e) => {
        // The Enter that opens the field is not let go yet, and its repeats would save and close it.
        if (e.key === "Enter") holdKey(e.nativeEvent);
      }}
      style={{
        display: "inline",
        margin: `${-reach}px 0`,
        padding: `${reach}px ${PENCIL_ROOM}px ${reach}px 0`,
        background: "transparent",
        border: "none",
        color: "inherit",
        font: "inherit",
        textAlign: "left",
        whiteSpace: "normal",
        // A button is a box of its own, as wide as its longest word: without this a name of one long word would run out of the line and never break.
        maxWidth: "100%",
        overflowWrap: "break-word",
        cursor: "pointer",
      }}
    >
      {props.name}
      {/* It stands in the room kept for it and takes none of the line, so it never wraps onto a line alone. Raised to the middle of the capitals. */}
      <Icon name="edit" size={PENCIL_PX} style={{ display: "inline-block", verticalAlign: `calc(0.364em - ${PENCIL_PX / 2}px)`, marginLeft: PENCIL_ROOM - PENCIL_PX, marginRight: -PENCIL_ROOM, color: theme.color.textMuted }} />
    </button>
  );
}

/**
 * The name being typed, on the drafts' rules (components/DraftField.tsx useDraft): it follows a
 * rename made elsewhere until someone types, and a panel that closes around
 * it saves what was typed. `home` is the name button's id, where Escape
 * sends focus (lib/escape.ts). The button is back by the time the room
 * asks, since the field closes as a key takes its focus.
 */
function NameField(props: { rename: HeaderRename; noteId: string | undefined; home: string; onLeave(byKey: boolean): void }) {
  const { rename } = props;
  const [draft, setDraft, focus, leave, box] = useDraft(rename.value);
  const byKey = useRef(false);
  const commit = () => {
    const name = draft.trim();
    if (name !== "" && name !== rename.value) rename.onRename(name);
  };
  leave.current = commit;
  useLayoutEffect(() => {
    const field = box.current;
    field?.focus();
    // Never select(): iOS ignores it on a box the viewer tapped.
    field?.setSelectionRange(0, field.value.length);
  }, [box]);
  // The name can stand on more lines than the field did, so it comes back once the click of a tap elsewhere has landed, not from under the finger.
  const onLeave = useRef(props.onLeave);
  onLeave.current = props.onLeave;
  useEffect(() => {
    let typed = false;
    return followTyping(() => document.activeElement === box.current, (typing) => {
      if (typed && !typing) onLeave.current(byKey.current);
      typed = typing;
    });
  }, [box]);
  return (
    <input
      ref={box}
      type="text"
      aria-label={rename.label}
      aria-describedby={props.noteId}
      data-focus-home={props.home}
      value={draft}
      {...{ [SAVED_VALUE_ATTR]: rename.value }}
      maxLength={80}
      enterKeyHint="done"
      autoComplete="off"
      onFocus={focus.onFocus}
      onChange={(e) => {
        focus.onType();
        setDraft(e.target.value);
      }}
      onBlur={() => {
        if (focus.onBlur()) commit();
      }}
      onKeyDown={(e) => {
        if (isComposing(e.nativeEvent)) return;
        byKey.current = e.key === "Enter" || (e.key === "Escape" && !e.defaultPrevented);
        if (e.key === "Enter") {
          // Focus is on the name by the time this key would press what has it, or repeat, and either would open the field again.
          e.preventDefault();
          holdKey(e.nativeEvent);
          e.currentTarget.blur();
        }
        focus.onKeyDown(e);
      }}
      // With all of its height in the column, so the picture stays at the middle of the lines beside it.
      style={{ ...fieldStyle(), display: "block", width: "100%", fontWeight: theme.weight.bold }}
    />
  );
}

/**
 * Words kept on one line, such as the size at the kind line's end,
 * "Medium (5 ft)", so a wrapped line never leaves "ft)" or "(5 ft)" alone
 * on its last line (FU32-FT-ALONE). Only for words far shorter than the
 * narrowest line.
 */
export function Unbroken(props: { children: ReactNode }) {
  return <span style={{ whiteSpace: "nowrap" }}>{props.children}</span>;
}

/**
 * "Companion of Thorn" where it opens Thorn's page: a quiet link, in the
 * line's own size and the text color with a line under it. Its press
 * reaches the touch size above and below the line without making the line
 * taller.
 */
function CompanionOfLink(props: { onClick(): void; children: ReactNode }) {
  const reach = reachOf(20);
  return (
    <button
      type="button"
      onClick={props.onClick}
      style={{
        display: "inline",
        // Over the reach of a term on the line below (components/Term.tsx), which would take the taps on the foot of its words.
        position: "relative",
        margin: `${-reach}px 0`,
        padding: `${reach}px 0`,
        background: "transparent",
        border: "none",
        color: theme.color.text,
        font: "inherit",
        textAlign: "left",
        textDecoration: "underline",
        textUnderlineOffset: 2,
        // As the name's button above.
        maxWidth: "100%",
        overflowWrap: "break-word",
        cursor: "pointer",
      }}
    >
      {props.children}
    </button>
  );
}
