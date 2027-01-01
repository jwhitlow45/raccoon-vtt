import QUICK_START from "../../docs/dm-quick-start.md?raw";
import PLAYER_GUIDE from "../../docs/player-guide.md?raw";
import type { MarkdownImage } from "../components/Markdown.tsx";
import { STARTS, type StartDoc } from "../features/guide/docs.ts";
import { DocsFrame, useSectionInAddress } from "../features/guide/DocsFrame.tsx";
import { DocTitle } from "../features/guide/DocsHeader.tsx";
import { GuideLead, GuideSectionView } from "../features/guide/GuideDocument.tsx";
import { docImageName, START_IMAGE_SIZE } from "../features/guide/guide.ts";
import { guideOutline, stepped, type GuideOutline } from "../features/guide/outline.ts";
import { parseDoc } from "../features/guide/parseDoc.ts";
import { theme } from "../lib/theme.ts";

/** Each picture is a file of the build, as the DM guide's are (pages/DmGuide.tsx). */
const IMAGES = import.meta.glob<string>("../../docs/quick-start/*.webp", { eager: true, query: "?url", import: "default" });

/** A page has few pictures and each is small, so they come with the page: a reader met grey frames where they loaded on the way down. */
function image(src: string): MarkdownImage | null {
  const name = docImageName("quick-start", src);
  const url = name ? IMAGES[`../../docs/quick-start/${name}`] : undefined;
  return url ? { url, ...START_IMAGE_SIZE, phone: true, eager: true } : null;
}

const OUTLINES: Record<StartDoc, GuideOutline> = {
  dm: guideOutline(parseDoc(QUICK_START)),
  player: guideOutline(parseDoc(PLAYER_GUIDE)),
};

/**
 * The DM quick start at /docs/dm-quick-start and the player guide at
 * /docs/player-guide, for anyone, signed in or not. Each is one file of the
 * repository's docs/, drawn with the DM guide's look and without its
 * contents: a few screens whose headings are their order.
 */
export default function StartGuide(props: { doc: StartDoc }) {
  const { title, description, steps = 0 } = STARTS[props.doc];
  const { intro, opening } = OUTLINES[props.doc];
  useSectionInAddress();
  return (
    <DocsFrame title={title}>
      <article style={{ minWidth: 0, fontSize: theme.font.input, lineHeight: 1.6, overflowWrap: "anywhere" }}>
        <DocTitle label="RaccoonVTT documentation" title={title} subtitle={description} />
        <GuideLead blocks={intro} image={image} />
        {stepped(opening, steps).map((section) => (
          <GuideSectionView key={section.id} section={section} image={image} opening />
        ))}
      </article>
    </DocsFrame>
  );
}
