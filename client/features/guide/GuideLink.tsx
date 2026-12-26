import { Go, GoLink, Line } from "../../components/kinds/index.ts";
import { theme } from "../../lib/theme.ts";
import { guideHref } from "./guide.ts";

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

/** For the DM's empty states, where a DM new to the app first looks: the way into the guide's quick start. */
export function QuickStartLink() {
  return (
    <p style={{ margin: 0, fontSize: theme.font.body14, lineHeight: theme.leading.body, color: theme.color.textMuted }}>
      New here? Start with{" "}
      <GoLink out href={guideHref("quick-start")}>
        the DM guide's quick start
      </GoLink>
      .
    </p>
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
