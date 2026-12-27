import { Children, createContext, useContext, useId, type CSSProperties, type ReactNode, type Ref } from "react";
import { pointerWords } from "../lib/pointerWords.ts";
import { theme } from "../lib/theme.ts";
import { useFoldMark } from "./foldMark.ts";
import { useHeld } from "./Held.tsx";
import { Icon } from "./Icon.tsx";
import { SIGNS } from "./kinds/signs.ts";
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
  // Inside a fold the sections part by space alone: the fold's own line already heads them (docs/design/design-v1-dice-ui.md 3.2). The fold's body
  // spaces them by space(4), so none adds its own bottom padding, and their labels are a level under the fold's heading.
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
 * alone so its name never changes with its state. The look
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
          <Icon name={fold.open ? SIGNS.opened : SIGNS.opens} size="sm" style={held || props.tone === "danger" ? undefined : { color: theme.color.textMuted }} />
          {props.label}
        </button>
      </Heading>
      {fold.summary}
    </div>
  );
}

/** Whether a section stands inside a fold (kinds Fold), whose line heads it. */
export const InGroup = createContext(false);

/**
 * The box around a fold, for code inside it that hands focus to the fold's
 * line once the pressed control goes, as Make a companion's does
 * (lib/handFocus.ts). It is no `section`, so this is how to find it.
 */
export const GROUP_BOX = "[data-panel-group]";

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

/** What went wrong with something picked or made, in the warning tone: read out as it comes up, and said on the line of a shut fold around it, as an ErrorText is. */
export function AlertNote(props: { children: string }) {
  useFoldMark(props.children);
  return (
    <div role="alert">
      <Note>{props.children}</Note>
    </div>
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
