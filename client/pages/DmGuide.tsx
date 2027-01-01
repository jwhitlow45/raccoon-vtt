import { useRef, useState } from "react";
import GUIDE from "../../docs/dm-guide.md?raw";
import { Dialog } from "../components/Dialog.tsx";
import { Open } from "../components/kinds/index.ts";
import { type MarkdownImage } from "../components/Markdown.tsx";
import { useLayoutSize } from "../features/device/layout.ts";
import { DM_GUIDE } from "../features/guide/docs.ts";
import { DOCS_COLUMN, DocsFrame, useSectionInAddress } from "../features/guide/DocsFrame.tsx";
import { DocTitle } from "../features/guide/DocsHeader.tsx";
import { GuideContents, GuideOutlineNav } from "../features/guide/GuideContents.tsx";
import { GuideLead, GuidePartView, GuideSectionView } from "../features/guide/GuideDocument.tsx";
import { docImageName, guideImageSize } from "../features/guide/guide.ts";
import { CONTENTS_ID, guideOutline, outlineIds } from "../features/guide/outline.ts";
import { parseDoc } from "../features/guide/parseDoc.ts";
import { useCurrentSection } from "../features/guide/useCurrentSection.ts";
import { theme } from "../lib/theme.ts";

/*
 * Every screenshot becomes a file of the build with a hashed name, so the
 * page reads nothing from disk at request time and the CSP's img-src 'self'
 * already covers them. Each loads only as the reader nears it.
 */
const IMAGES = import.meta.glob<string>("../../docs/dm-guide/*.webp", { eager: true, query: "?url", import: "default" });

function image(src: string): MarkdownImage | null {
  const name = docImageName("dm-guide", src);
  const url = name ? IMAGES[`../../docs/dm-guide/${name}`] : undefined;
  return name && url ? { url, ...guideImageSize(name) } : null;
}

const OUTLINE = guideOutline(parseDoc(GUIDE));
const IDS = outlineIds(OUTLINE);

const OUTLINE_WIDTH = 240;
const OUTLINE_GAP = theme.space(14);
/** From this layout width the outline stands beside the text. Narrower, the Contents button opens it as a sheet. */
const OUTLINE_MIN_WIDTH = DOCS_COLUMN + OUTLINE_GAP + OUTLINE_WIDTH + theme.space(12);

/**
 * The DM guide at /docs/dm-guide, for anyone, signed in or not. It is the
 * repository's docs/dm-guide.md, drawn as a printed guide
 * (docs/design/design-v1-guide-look.md): a title, a contents of numbered parts
 * and sections built from the headings (features/guide/outline.ts), and
 * each part opening like a chapter. Each heading has the id GitHub gives
 * it, so /docs/dm-guide#areas opens on Areas here and on GitHub alike.
 *
 * On a wide screen an outline stands beside the text and marks the
 * section being read. Narrower, a Contents button opens it as a sheet.
 */
export default function DmGuide() {
  useSectionInAddress();
  const wide = useLayoutSize().width >= OUTLINE_MIN_WIDTH;
  const current = useCurrentSection(IDS);
  const [sheet, setSheet] = useState(false);
  const contentsButton = useRef<HTMLButtonElement>(null);
  /** Where focus goes as the sheet closes: back to the Contents button, or to the heading a pick chose. */
  const chosen = useRef<HTMLElement | null>(null);

  const article = (
    <article style={{ minWidth: 0, fontSize: theme.font.input, lineHeight: 1.6, overflowWrap: "anywhere" }}>
      <DocTitle label="RaccoonVTT documentation" title={DM_GUIDE.title} subtitle={DM_GUIDE.description} />
      <GuideLead blocks={OUTLINE.intro} image={image} />
      <GuideContents outline={OUTLINE} />
      {OUTLINE.opening.map((section) => (
        <GuideSectionView key={section.id} section={section} image={image} opening />
      ))}
      {OUTLINE.parts.map((part, i) => (
        <GuidePartView key={part.id} part={part} next={OUTLINE.parts[i + 1] ?? null} image={image} />
      ))}
    </article>
  );

  return (
    <DocsFrame title={DM_GUIDE.title} width={wide ? OUTLINE_WIDTH + OUTLINE_GAP + DOCS_COLUMN : undefined}>
      {wide ? (
        <div style={{ display: "grid", gridTemplateColumns: `${OUTLINE_WIDTH}px minmax(0, ${DOCS_COLUMN}px)`, columnGap: OUTLINE_GAP, alignItems: "start" }}>
          {/* It scrolls on its own when a part's sections run past the window, and keeps the place being read in view. */}
          <aside style={{ position: "sticky", top: 0, maxHeight: "100dvh", overflowY: "auto", padding: `${theme.space(10)}px ${theme.space(1)}px ${theme.space(6)}px` }}>
            <GuideOutlineNav
              outline={OUTLINE}
              current={current}
              all={false}
              header={
                <a
                  href={`#${CONTENTS_ID}`}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    minHeight: theme.space(8),
                    fontSize: theme.font.small,
                    fontWeight: theme.weight.bold,
                    letterSpacing: "0.1em",
                    textTransform: "uppercase",
                    color: theme.color.textMuted,
                    textDecoration: "none",
                  }}
                >
                  Contents
                </a>
              }
            />
          </aside>
          {article}
        </div>
      ) : (
        article
      )}
      {wide ? null : (
        // The way around a long page stays one tap away from anywhere in it.
        <div
          style={{
            position: "fixed",
            right: `calc(${theme.safe.right} + ${theme.space(4)}px)`,
            bottom: `calc(${theme.safe.bottom} + ${theme.space(4)}px)`,
            display: "flex",
            borderRadius: theme.radius.md,
            background: theme.color.surfaceRaised,
            boxShadow: theme.shadow.float,
          }}
        >
          <Open
            ref={contentsButton}
            open={sheet}
            menu="dialog"
            onClick={() => {
              // Set on each opening, so a sheet dismissed after an earlier pick gives focus back here, not to that pick's heading. A tap on a phone may not focus the button, so the dialog's own fallback can't be relied on.
              chosen.current = contentsButton.current;
              setSheet(true);
            }}
          >
            Contents
          </Open>
        </div>
      )}
      {sheet ? (
        <Dialog title="Contents" phone="sheet" width="sm" onClose={() => setSheet(false)} opener={chosen} bodyStyle={{ padding: `${theme.space(2)}px ${theme.space(4)}px ${theme.space(4)}px` }}>
          <GuideOutlineNav
            outline={OUTLINE}
            current={current}
            all
            onPick={(id) => {
              // The page goes to the chosen heading behind the sheet, the address keeps it for Back, and focus lands on it as the sheet closes.
              const heading = document.getElementById(id);
              if (location.hash !== `#${id}`) history.pushState(null, "", `#${id}`);
              heading?.scrollIntoView();
              chosen.current = heading;
              setSheet(false);
            }}
          />
        </Dialog>
      ) : null}
    </DocsFrame>
  );
}
