import { Children, createContext, useContext, useId, type CSSProperties, type ReactNode, type Ref } from "react";
import { pointerWords } from "../lib/pointerWords.ts";
import { theme } from "../lib/theme.ts";
import { useHeld } from "./Held.tsx";
import { Icon, type IconName } from "./Icon.tsx";
import { useOpenedInView } from "./openedInView.ts";

/**
 * The parts every panel lays itself out with (docs/design/design-v1-visual.md
 * 2.3): sections split by a line, each opened by its title, and the
 * muted help and warning notes under a control. They replace the five
 * Groups, four Sections, five Notes, the Help, two Hints and Muted that
 * panels each drew their own way.
 *
 * A panel body has padding `space(4)`, which the sheet and the side panel
 * already give it. A panel never repeats its own title as its first label:
 * the sheet's header and the side panel's tab already say it.
 */

/**
 * A section's label, in the look every section's title has (`titleLook`).
 * The danger tone is for a section about something that cannot be undone
 * (the DM link, deleting the room), in `dangerText`, 5.9:1 on a surface.
 * `action` sits at the right, such as "Reorder" beside "All scenes".
 *
 * `data-section-label` marks the label for the spacing check
 * (e2e/helpers/spacing.ts): on the heading when it stands alone, on its
 * row when it shares one with an action or a fold, so whatever wraps in
 * that row counts as the label.
 */
export function SectionLabel(props: {
  children: ReactNode;
  id?: string;
  tone?: "danger";
  action?: ReactNode;
  level?: 2 | 3 | 4;
  /** -1 for a label that takes focus when what had it went away, as a re-sync's sections do (docs/design/design-v1-resync.md 3.6). */
  tabIndex?: number;
  /** The room search's anchor id (features/search/entry.ts), which also lets the label take focus from script, where the search lands. */
  search?: string;
  /** Id of a line that describes the label, which then takes focus from script: where focus goes when a control in the section took itself away. */
  describedBy?: string;
}) {
  const Heading = props.level === 2 ? "h2" : props.level === 4 ? "h4" : "h3";
  const label = (
    // Its own width first ("1 1 auto", as FoldLabel's), so in the wrapping row below an action that does not fit beside it wraps under it. With a basis of 0 the action always took the line, and narrow fonts squeezed the label to a few pixels, its words running into the buttons.
    <Heading
      id={props.id}
      tabIndex={props.tabIndex ?? (props.search || props.describedBy ? -1 : undefined)}
      aria-describedby={props.describedBy}
      data-search={props.search}
      data-section-label={props.action ? undefined : ""}
      style={{ flex: "1 1 auto", minWidth: 0, margin: 0, ...titleLook(props.tone) }}
    >
      {props.children}
    </Heading>
  );
  if (!props.action) return label;
  return (
    // The action wraps under the label where a narrow panel has no room for both, rather than run out of the panel.
    <div data-section-label="" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: theme.space(2), minHeight: theme.touch }}>
      {label}
      {props.action}
    </div>
  );
}

/** The one look of a section's title: 16 px, weight 600, as a Part draws it (kinds/Parts.tsx), so a page of the older parts and one of the kinds head their sections alike. */
export function titleLook(tone?: "danger"): CSSProperties {
  return {
    fontSize: theme.font.input,
    fontWeight: theme.weight.strong,
    lineHeight: theme.leading.tight,
    overflowWrap: "break-word",
    color: tone === "danger" ? theme.color.dangerText : theme.color.text,
  };
}

/**
 * The small label of a few things together, below a section's title and
 * quieter: a popover's title and a menu's group labels
 * (components/Popover.tsx, components/Menu.tsx), where a heading would
 * break the menu's roles, and the words beside a row of choices.
 */
export function sectionLabelLook(tone?: "danger"): CSSProperties {
  return {
    fontSize: theme.font.small,
    fontWeight: theme.weight.bold,
    lineHeight: theme.leading.tight,
    color: tone === "danger" ? theme.color.dangerText : theme.color.textMuted,
  };
}

/**
 * A part of a panel under its label. Sections stack with a 1 px line
 * between them and `space(4)` above and below it. The first section of a
 * panel passes `divider={false}`, since nothing sits above it.
 *
 * A screen reader moves between sections by their labels, which are
 * headings. A section is a named region (a landmark) only with `region`:
 * a sheet that is itself a region, holding five more for the DM tab's
 * sections, made a landmark list too long to use.
 */
export function Section(props: {
  label?: ReactNode;
  tone?: "danger";
  action?: ReactNode;
  divider?: boolean;
  /** Makes the section a region named by its label. Rare: for a part a reader would jump to from the landmark list. */
  region?: boolean;
  /**
   * Makes the label a disclosure (docs/design/design-v1-token-panel.md 3.5):
   * folded, the section's content is not drawn. `summary` sits after the
   * disclosure, outside it, on the label's row, such as the owners' names.
   * `foldRef` is the disclosure button, for a caller that moves focus there.
   * With `keep`, folded content stays mounted and hidden instead, in one
   * column of its own, so work under way in it lasts through a fold: an
   * upload a fold would otherwise abort, or counts typed and not applied
   * (the scene settings' groups, docs/design/design-v1-map-discovery.md 8.4).
   * `describedBy` names the summary's id where the summary describes the
   * fold, such as Up next's next track (docs/design/design-v1-sound-layout.md 9).
   */
  fold?: { open: boolean; onToggle(): void; summary?: ReactNode; foldRef?: Ref<HTMLButtonElement>; keep?: boolean; describedBy?: string };
  /**
   * The room search's anchor id for the section (features/search/entry.ts),
   * on its label's heading: the search lands on a section's header, so a
   * fold's button takes the focus and a plain label takes it from script.
   */
  search?: string;
  /** SectionLabel's `describedBy`, for a section with no fold. */
  describedBy?: string;
  children: ReactNode;
  style?: CSSProperties;
}) {
  const id = useId();
  // Inside a Group the sections part by space alone: the group's own line already heads them (docs/design/design-v1-dice-ui.md 3.2). The group's body
  // spaces them by space(4), so none adds its own bottom padding, and their labels are a level under the group's heading.
  const inGroup = useContext(InGroup);
  const divider = props.divider ?? !inGroup;
  const opened = useOpenedInView<HTMLElement>(props.fold?.open === true);
  if (props.fold) {
    const { fold } = props;
    const toggle = () => {
      opened.pressing();
      fold.onToggle();
    };
    return (
      <section
        ref={opened.whole}
        aria-labelledby={props.region ? id : undefined}
        style={{
          display: "grid",
          gridTemplateColumns: "minmax(0, 1fr)",
          gap: theme.space(2),
          paddingTop: divider ? theme.space(2) : 0,
          paddingBottom: inGroup ? 0 : fold.open ? theme.space(4) : theme.space(2),
          borderTop: divider ? `${theme.line.border}px solid ${theme.color.border}` : undefined,
          ...props.style,
        }}
      >
        <FoldLabel id={id} label={props.label} tone={props.tone} fold={{ ...fold, onToggle: toggle }} level={inGroup ? 4 : 3} search={props.search} />
        {fold.keep ? (
          <div hidden={!fold.open} style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(2) }}>
            {props.children}
          </div>
        ) : fold.open ? (
          props.children
        ) : null}
      </section>
    );
  }
  return (
    <section
      aria-labelledby={props.region && props.label ? id : undefined}
      style={{
        display: "grid",
        // One column no wider than the panel: an auto column grows to its widest unbreakable child, such as a stat block's ability table, and the whole panel then scrolls sideways.
        gridTemplateColumns: "minmax(0, 1fr)",
        gap: theme.space(2),
        paddingTop: divider ? theme.space(4) : 0,
        paddingBottom: inGroup ? 0 : theme.space(4),
        borderTop: divider ? `${theme.line.border}px solid ${theme.color.border}` : undefined,
        ...props.style,
      }}
    >
      {props.label ? (
        <SectionLabel id={id} tone={props.tone} action={props.action} level={inGroup ? 4 : 3} search={props.search} describedBy={props.describedBy}>
          {props.label}
        </SectionLabel>
      ) : null}
      {props.children}
    </section>
  );
}

/**
 * A foldable section's label: a heading holding one full-width 44 px
 * button with a chevron and the label, `aria-expanded`, named by the label
 * alone so its name never changes with its state (Button.tsx). The look
 * is the section label's (`titleLook`), its chevron muted. Whatever a
 * caller adds after it, a summary, stays outside the button.
 */
function FoldLabel(props: { id: string; label: ReactNode; tone?: "danger"; fold: NonNullable<Parameters<typeof Section>[0]["fold"]>; level: 3 | 4; search?: string }) {
  const { fold } = props;
  const Heading = props.level === 4 ? "h4" : "h3";
  const held = useHeld();
  return (
    <div data-section-label="" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", columnGap: theme.space(2) }}>
      <Heading id={props.id} data-search={props.search} style={{ flex: "1 1 auto", minWidth: 0, margin: 0, display: "flex" }}>
        <button
          ref={fold.foldRef}
          type="button"
          aria-expanded={fold.open}
          aria-describedby={fold.describedBy}
          disabled={held || undefined}
          onClick={(e) => {
            // Focus first, so a field being typed in blurs and commits before the fold hides or unmounts it, even when the press moved no focus (an assistive technology's click, or Safari, whose buttons take no focus on a click).
            e.currentTarget.focus();
            fold.onToggle();
          }}
          style={{
            flex: 1,
            display: "flex",
            alignItems: "center",
            gap: theme.space(1),
            minHeight: theme.touch,
            padding: 0,
            background: "transparent",
            border: "none",
            ...titleLook(props.tone),
            ...(held ? { color: theme.color.textDisabled } : null),
            fontFamily: theme.font.body,
            textAlign: "left",
            cursor: held ? "default" : "pointer",
          }}
        >
          <Icon name={fold.open ? "chevronDown" : "chevronRight"} size="sm" style={held || props.tone === "danger" ? undefined : { color: theme.color.textMuted }} />
          {props.label}
        </button>
      </Heading>
      {fold.summary}
    </div>
  );
}

export const InGroup = createContext(false);

/**
 * A group's box and its fold, for code inside a group that hands focus to
 * its heading once the pressed control goes, as Make a companion's does
 * (lib/handFocus.ts). A group is no `section`, so these are how to find it.
 */
export const GROUP_BOX = "[data-panel-group]";
export const GROUP_FOLD = "[data-group-fold]";

/** A group's header row on one line. */
const GROUP_ROW = 48;
/** The name's line box: 16 px at the tight leading. */
const NAME_LINE = theme.font.input * theme.leading.tight;

/**
 * How a folded group's summary cuts its words with "…" and still shows
 * whole the frame a proficiency mark draws 1 px outside its first or last
 * word (D-261030-527). Clip cuts with "…" as hidden does, and unlike
 * hidden takes a margin, so the summary clips 1 px out from a box and
 * words that stay where they are. WebKit, so every browser on an iPhone,
 * takes no clip margin: there the summary is hidden with 1 px of padding at
 * each side, which its margins take back, the auto left one wherever the
 * line has room, so a summary cut with "…" starts 1 px further in.
 */
export function summaryClip(): CSSProperties {
  const css = (globalThis as { CSS?: { supports?(property: string, value: string): boolean } }).CSS;
  if (css?.supports?.("overflow-clip-margin", "1px") ?? true) return { overflow: "clip", overflowClipMargin: 1 };
  return { overflow: "hidden", paddingInline: 1, marginRight: -1 };
}
const SUMMARY_CLIP = summaryClip();

/** A group's header folds its body (`open` and `onToggle`), or is one button that opens what it names elsewhere (`onOpen`), never both. */
export type GroupProps = {
  label: string;
  /** Its icon, after the chevron and before its name (docs/design/design-v1-icons-2.md 5), in the chevron's muted color. */
  icon?: IconName;
  summary?: ReactNode;
  /** On the header's row after the name, outside the disclosure: "Take a shape", "Attach a stat block". */
  action?: ReactNode;
  /**
   * More ids, space separated, that describe the header's button after the
   * summary: a tag in `action`, such as Fog and vision's "No walls", or an
   * attention badge (docs/design/design-v1-panel-groups.md 6.1), whose words a
   * screen reader would otherwise never hear from the fold.
   */
  describedBy?: string;
  /**
   * The folded summary asks for its whole words (docs/design/design-v1-panel-groups.md
   * 4.2): beside the name only where it fits whole, else on a line of its
   * own under the name, cut with "…" only where that line is too short.
   * Without it the summary asks for its floor, as below.
   */
  wholeSummary?: boolean;
  /**
   * An empty space the width of the chevron or the icon this group lacks,
   * so its name lines up with peers that have one (6.1): Join requests,
   * which never folds, over folding groups, or New scene, with no icon,
   * over groups that wear one.
   */
  reserve?: "chevron" | "icon";
  /** The line over the group, as a Section's `divider`. A panel's first group passes false, so no line sits just under the panel's header. */
  divider?: boolean;
  /**
   * The room search's anchor id for the group (features/search/entry.ts),
   * on its header's heading: the search lands on a group's header, its fold
   * or open button taking the focus, and the heading itself where it has
   * neither, never a control in the body as a mark on the whole group would.
   */
  search?: string;
} & (
  | {
      /** Absent for a group that never folds, such as a stat block whose character is not in view: the same row, with no chevron. */
      open?: boolean;
      onToggle?(): void;
      foldRef?: Ref<HTMLButtonElement>;
      /** The fold button's name where the group's name alone would name another control on the screen too. It begins with the group's name. */
      foldName?: string;
      /** `sections` for a group of Sections, parted by `space(4)`. A group of fields and lines, the default, keeps a Section's own `space(2)`. */
      holds?: "sections" | "rows";
      /** Folded content stays mounted and hidden, as a Section fold's `keep`: work under way in it lasts through a fold (the scene settings' groups, docs/design/design-v1-design-pass.md 4.1). */
      keep?: boolean;
      children?: ReactNode;
      onOpen?: undefined;
      openLabel?: undefined;
    }
  | {
      /**
       * Makes the header one button that opens what the group names where it
       * lives (docs/design/design-v1-scenes-reorg.md 9), a row that only jumps
       * to another panel, which no panel draws since docs/design/design-v1-sound-layout.md 6. It holds no
       * body and never folds, so it has no `aria-expanded`, and its summary
       * always shows, with a chevron at the row's end where a peer's body
       * would open. It keeps a group's 48 px row, lead and line, so it reads
       * as a peer of the folding groups around it.
       */
      onOpen(): void;
      /** The button's name where the group's name alone says too little: "Weather: Heavy rain · Strong wind, in Goblin cave's settings". */
      openLabel?: string;
      open?: undefined;
      onToggle?: undefined;
      foldRef?: undefined;
      foldName?: undefined;
      holds?: undefined;
      keep?: undefined;
      children?: undefined;
    }
);

/**
 * A fold of a panel's sections that belong together by use (the Token
 * panel's Combat, Notes and Position, docs/design/design-v1-dice-ui.md 5): a 48 px
 * row with a chevron, the group's icon where it has one, its name at 16 px
 * weight 700, and when folded a one-line summary of what it holds ("HP
 * 18/24 · 2 conditions") at the row's end. Where the row cannot hold the
 * name and the summary's least beside it, the summary takes a line of its
 * own under the name, and the row grows by that line. Groups
 * part by a 1 px line, and the sections inside part by `space(4)`, keeping
 * their labels as h4 under the group's h3. Only the group has a line over
 * it, a chevron and an icon, which tells the two levels apart. A group of fields rather than sections spaces them as a
 * Section does. A group is no landmark: its heading is enough to move by, and
 * the Token panel held up to eight regions when each was one (Section).
 */
export function Group(props: GroupProps) {
  const id = useId();
  const summaryId = `${id}-summary`;
  const opens = props.onOpen !== undefined;
  const folds = !opens && props.open !== undefined && props.onToggle !== undefined;
  const open = props.open ?? true;
  const opened = useOpenedInView<HTMLDivElement>(folds && open);
  // Marked so a check finds every group's name, a group with no fold included, which has no button to find it by (e2e/alignmentRoom.ts).
  const name = (
    <span id={id} data-group-name="" style={{ flex: "0 1 auto", minWidth: 0, fontSize: theme.font.input, fontWeight: theme.weight.bold, lineHeight: theme.leading.tight }}>
      {props.label}
    </span>
  );
  /*
   * The summary asks the row for its floor, a few words, or for its words,
   * whichever is less ("None" asks for its one word): it shares the name's
   * line wherever the name and that much fit, grows up to its words, and
   * wraps under the name where they do not, rather than cut the name or
   * shrink to nothing (docs/design/design-v1-design-pass.md 4.1). Its auto margin
   * sets its words at the row's end on either line. Its width asks the
   * header's row for the same least, so an action ("Attach a stat block")
   * keeps the name's line wherever the name and that least leave it room,
   * rather than wrap for the summary's whole words.
   */
  /*
   * A whole summary asks for its words alone: the row wraps it under the
   * name wherever name and words do not fit on one line, and it shrinks,
   * cut, only where its own line is narrower than its words.
   */
  const ask: CSSProperties = props.wholeSummary ? { flex: "0 1 auto", minWidth: 0 } : { flex: "1 1 4em", width: "4em", minWidth: 0, maxWidth: "max-content" };
  // A group that opens elsewhere shows its summary always: it has no body to show instead.
  const summary =
    (!open || opens) && props.summary ? (
      <span
        id={summaryId}
        style={{
          ...ask,
          marginLeft: "auto",
          textAlign: "right",
          fontSize: theme.font.small,
          fontWeight: theme.weight.regular,
          lineHeight: theme.leading.body,
          color: theme.color.textMuted,
          whiteSpace: "nowrap",
          ...SUMMARY_CLIP,
          textOverflow: "ellipsis",
        }}
      >
        {props.summary}
      </span>
    ) : null;
  /*
   * The chevron and the icon take a column of their own, as tall as the
   * name's line, so they stand by the name's first line when the summary
   * or the name wraps, and the summary's line starts at the name's edge.
   * The row pads the name's line to 48 px, so a wrapped summary adds its
   * own line and nothing more. All of it is CSS, so the static markup and
   * the first paint lay out alike.
   */
  const chevron = folds ? <Icon name={open ? "chevronDown" : "chevronRight"} size="sm" /> : props.reserve === "chevron" ? <Reserved /> : null;
  const icon = props.icon ? (
    <span aria-hidden data-group-icon="" style={{ display: "flex" }}>
      <Icon name={props.icon} size="sm" />
    </span>
  ) : props.reserve === "icon" ? (
    <Reserved />
  ) : null;
  const hasLead = chevron !== null || icon !== null;
  const head: CSSProperties = {
    display: "grid",
    // A group that opens elsewhere ends in its chevron's own column, as tall as the name's line, so the chevron stands by the name when the summary wraps under it.
    gridTemplateColumns: [hasLead ? "auto" : null, "minmax(0, 1fr)", opens ? "auto" : null].filter(Boolean).join(" "),
    alignItems: "start",
    alignContent: "center",
    columnGap: theme.space(2),
    minHeight: GROUP_ROW,
    paddingBlock: (GROUP_ROW - NAME_LINE) / 2,
    flex: 1,
    minWidth: 0,
  };
  const lead = hasLead ? (
    <span style={{ display: "flex", alignItems: "center", gap: theme.space(2), height: NAME_LINE, color: theme.color.textMuted }}>
      {chevron}
      {icon}
    </span>
  ) : null;
  const words = (
    <span style={{ display: "flex", flexWrap: "wrap", alignItems: "center", columnGap: theme.space(2), minWidth: 0 }}>
      {name}
      {summary}
    </span>
  );
  const trail = opens ? (
    <span style={{ display: "flex", alignItems: "center", height: NAME_LINE, color: theme.color.textMuted }}>
      <Icon name="chevronRight" size="sm" />
    </span>
  ) : null;
  // The summary first, then what the caller adds, such as a tag in the action that the fold's own words leave out.
  const described = [summary ? summaryId : null, props.describedBy || null].filter(Boolean).join(" ") || undefined;
  const button: CSSProperties = {
    ...head,
    paddingInline: 0,
    background: "transparent",
    border: "none",
    color: theme.color.text,
    fontFamily: theme.font.body,
    textAlign: "left",
    cursor: "pointer",
  };
  const body = props.children && (open || props.keep);
  return (
    <div ref={opened.whole} data-panel-group="" style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", borderTop: props.divider === false ? undefined : `${theme.line.border}px solid ${theme.color.border}` }}>
      {/* The action wraps under the name where both do not fit, as Add a stat block and Take a shape do in a narrow card, rather than run over it. */}
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: theme.space(2), minHeight: GROUP_ROW }}>
        <h3 data-search={props.search} tabIndex={props.search && !opens && !folds ? -1 : undefined} style={{ margin: 0, display: "flex", flex: "1 1 auto", minWidth: 0 }}>
          {opens ? (
            <button
              type="button"
              // Its own mark, apart from a fold's, so a check or a helper that finds folds by data-group-fold never takes it for one.
              data-group-open=""
              aria-label={props.openLabel}
              aria-labelledby={props.openLabel ? undefined : id}
              aria-describedby={described}
              onClick={(e) => {
                // As a fold: focus first, so a field being typed in commits before the press takes focus elsewhere.
                e.currentTarget.focus();
                props.onOpen?.();
              }}
              style={button}
            >
              {lead}
              {words}
              {trail}
            </button>
          ) : folds ? (
            <button
              ref={props.foldRef}
              type="button"
              data-group-fold=""
              // Named by the group's name alone, so the name never changes as it folds. The summary describes it.
              aria-label={props.foldName}
              aria-labelledby={props.foldName ? undefined : id}
              aria-describedby={described}
              aria-expanded={open}
              onClick={(e) => {
                // As FoldLabel: focus first, so a field being typed in commits before the fold hides or unmounts it.
                e.currentTarget.focus();
                opened.pressing();
                props.onToggle?.();
              }}
              style={button}
            >
              {lead}
              {words}
            </button>
          ) : (
            <span style={head}>
              {lead}
              {words}
            </span>
          )}
        </h3>
        {props.action}
      </div>
      {body ? (
        <InGroup.Provider value={true}>
          <div
            hidden={!open}
            style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(props.holds === "sections" ? 4 : 2), paddingTop: theme.space(1), paddingBottom: theme.space(4) }}
          >
            {props.children}
          </div>
        </InGroup.Provider>
      ) : null}
    </div>
  );
}

/** The space a group's missing chevron or icon keeps (Group's `reserve`): both are `sm` icons. */
function Reserved() {
  return <span aria-hidden data-group-reserve="" style={{ display: "block", flex: "none", width: theme.icon.sm, height: theme.icon.sm }} />;
}

const HELP: CSSProperties = { margin: 0, fontSize: theme.font.small, lineHeight: theme.leading.body, color: theme.color.textMuted };

/**
 * `tapWords` says the line's own text is fixed words that say "Tap": a mouse
 * reads "Click" in them, and a touch screen keeps "Tap". Text from the room
 * (a creature, scene or page name, or what someone typed) must not be in it,
 * as a thing named "Tap" would be reworded: a line with names words itself
 * with pointerWords(template, names) and leaves `tapWords` off.
 */
function pointed(children: ReactNode, tapWords: true | undefined): ReactNode {
  if (tapWords !== true) return children;
  if (typeof children === "string") return pointerWords(children);
  return Children.map(children, (child) => (typeof child === "string" ? pointerWords(child) : child));
}

/** A line that explains, under a control or a section's label. Give it an `id` and point the control's `aria-describedby` at it. */
export function Help(props: { children: ReactNode; id?: string; style?: CSSProperties; tapWords?: true }) {
  return (
    <p id={props.id} style={{ ...HELP, ...props.style }}>
      {pointed(props.children, props.tapWords)}
    </p>
  );
}

/** Help in the warning tone: what a setting or an action will cost ("Players lose what they explored"). */
export function Note(props: { children: ReactNode; id?: string; style?: CSSProperties; tapWords?: true }) {
  return (
    <p id={props.id} style={{ ...HELP, color: theme.color.warning, ...props.style }}>
      {pointed(props.children, props.tapWords)}
    </p>
  );
}
