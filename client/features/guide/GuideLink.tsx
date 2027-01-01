import { Go, GoLink, Line } from "../../components/kinds/index.ts";
import { theme } from "../../lib/theme.ts";
import { STARTS, type DocEntry } from "./docs.ts";
import { guideHref } from "./guide.ts";

/** Opens a doc in a new tab, so the room stays connected and where it was. Call it in the press's own handler, or a browser takes the tab for a pop-up and blocks it. */
export function openDoc(path: string): void {
  window.open(path, "_blank", "noopener");
}

/**
 * A link to the DM guide, or to one of its sections. It opens in a new
 * tab, so the room stays connected and where it was. `name` is the link's
 * full name for a screen reader, which must hold its visible text.
 */
export function GuideLink(props: { section?: string; name: string; children: string }) {
  return (
    <Line>
      <Go out href={guideHref(props.section)} aria-label={props.name}>
        {props.children}
      </Go>
    </Line>
  );
}

/** A panel's empty state is where someone new to the app first looks, so it holds the way into the page written for them, at the section on what the panel does. */
function NewHere(props: { lead?: string; href: string; children: string }) {
  return (
    <p style={{ margin: 0, fontSize: theme.font.body14, lineHeight: theme.leading.body, color: theme.color.textMuted }}>
      New here?{props.lead ? ` ${props.lead}` : null}{" "}
      <GoLink out href={props.href}>
        {props.children}
      </GoLink>
      .
    </p>
  );
}

/** For a DM: the quick start, or its step on what the panel does. */
export function QuickStartLink(props: { section?: "the-fight" }) {
  return (
    <NewHere lead="Start with the" href={props.section ? `${STARTS.dm.path}#${props.section}` : STARTS.dm.path}>
      {STARTS.dm.title}
    </NewHere>
  );
}

/** For a player in Initiative before a fight: how their own turn goes. */
export function YourTurnLink() {
  return <NewHere href={`${STARTS.player.path}#your-turn`}>See how a turn goes</NewHere>;
}

/**
 * The same on the pages outside a room, Home and Join, where the link is a
 * control of a finger's height. Its name stays on one line: where the two
 * don't fit side by side, the words before it stand over it. The link has a
 * Line of its own, which puts its letters, not its tap area, at the edge
 * and beside the words.
 */
export function NewHereLine(props: { doc: DocEntry }) {
  return (
    <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", columnGap: theme.space(1) }}>
      <span style={{ fontSize: theme.font.body14, color: theme.color.textMuted }}>New here? Start with the</span>
      <Line>
        <Go out href={props.doc.path}>
          {props.doc.title}
        </Go>
      </Line>
    </div>
  );
}

/**
 * The foot of a panel the guide covers, for the DM: a "Guide" link to
 * the panel's section, out of the way of the header and of the panel's own
 * controls.
 */
export function PanelGuideLink(props: { section: string; panel: string }) {
  return (
    // In front of a Foot the page's own gap is over it (components/kinds/ActionRow.tsx).
    <div style={{ marginTop: `var(--rvtt-end-gap, ${theme.space(4)}px)` }}>
      <GuideLink section={props.section} name={`Guide, ${props.panel} in the DM guide`}>
        Guide
      </GuideLink>
    </div>
  );
}
