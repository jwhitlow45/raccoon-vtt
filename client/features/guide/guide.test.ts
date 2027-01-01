import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { createStore } from "zustand/vanilla";
import { member, room } from "#shared/testutil.ts";
import type { Block, Inline } from "../../components/markdown.ts";
import { parseRoute } from "../../lib/router.ts";
import { PANELS } from "../panels.ts";
import { sniffImage } from "../uvtt/image.ts";
import { STARTS } from "./docs.ts";
import { GUIDE_PATH, guideHref, guideImageName, guideImageSize, startImageName } from "./guide.ts";
import { parseDoc } from "./parseDoc.ts";

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { PanelGuideLink, QuickStartLink, YourTurnLink } = await import("./GuideLink.tsx");

const DOCS = new URL("../../../docs/", import.meta.url);
const SOURCE = readFileSync(new URL("dm-guide.md", DOCS), "utf8");
const BLOCKS = parseDoc(SOURCE);

function inlinesOf(blocks: Block[]): Inline[][] {
  return blocks.flatMap((b): Inline[][] => {
    switch (b.kind) {
      case "heading":
      case "paragraph":
        return [b.content];
      case "list":
        return [...b.items, ...(b.sub ?? []).flat()];
      case "table":
        return [...b.header, ...b.rows.flat()];
      case "quote":
        return inlinesOf(b.blocks);
      case "image":
        return [];
    }
  });
}

function linksIn(content: Inline[]): string[] {
  return content.flatMap((n) => (n.kind === "link" ? [n.href, ...linksIn(n.children)] : n.kind === "bold" || n.kind === "italic" ? linksIn(n.children) : []));
}

const IDS = new Set(BLOCKS.flatMap((b) => (b.kind === "heading" && b.id ? [b.id] : [])));
const IMAGES = BLOCKS.flatMap((b) => (b.kind === "image" ? [b.src] : []));

describe("the DM guide's page", () => {
  test("/docs/dm-guide is the guide, in production builds too", () => {
    assert.equal(GUIDE_PATH, "/docs/dm-guide");
    assert.deepEqual(parseRoute("/docs/dm-guide", { dev: false }), { name: "guide" });
    assert.deepEqual(parseRoute("/docs/dm-guide/", { dev: false }), { name: "guide" });
    assert.deepEqual(parseRoute("/docs/features", { dev: false }), { name: "notFound" });
    assert.equal(guideHref(), "/docs/dm-guide");
    assert.equal(guideHref("areas"), "/docs/dm-guide#areas");
  });

  test("the page drops the guide's own title, which it shows as its heading", () => {
    assert.ok(SOURCE.startsWith("# DM guide\n"));
    assert.ok(!BLOCKS.some((b) => b.kind === "heading" && b.id === "dm-guide"));
  });

  test("every link to a section finds its heading, and the Contents button's target is there", () => {
    assert.ok(IDS.has("contents"));
    const anchors = inlinesOf(BLOCKS)
      .flatMap(linksIn)
      .filter((href) => href.startsWith("#"));
    assert.ok(anchors.length > 40, `only ${anchors.length} links to sections`);
    for (const href of anchors) assert.ok(IDS.has(href.slice(1)), `${href} has no heading`);
  });

  test("the section ids are the ones GitHub gives, so one link works in both places", () => {
    for (const id of ["quick-start", "initiative", "areas", "hp-damage-and-conditions", "ping-look-here-and-pins", "map-phases-imports-and-exports", "a-forest-road-ambush"]) {
      assert.ok(IDS.has(id), id);
    }
  });

  test("each panel's Guide link finds its section", () => {
    const linked = PANELS.filter((p) => p.guide !== undefined);
    assert.deepEqual(
      linked.map((p) => p.id).sort(),
      ["areas", "characters", "dice", "dm", "encounters", "monsters", "outliner", "scenes", "sound", "time", "token", "tracker"],
    );
    for (const p of linked) assert.ok(IDS.has(p.guide!), `${p.id}: #${p.guide}`);
    // Time and Sound link the sections they linked before Ambiance (docs/design/design-v1-sound-layout.md 4.4).
    assert.deepEqual(Object.fromEntries(linked.filter((p) => p.id === "sound" || p.id === "time").map((p) => [p.id, p.guide])), { sound: "music-and-sound", time: "time-and-the-calendar" });
    assert.ok(IDS.has("quick-start"), "the address links outside the app hold");
  });

  test("Library in the Sound panel has no Guide link of its own: the panel's, at its foot, serves both views", async () => {
    assert.equal(PANELS.find((p) => p.id === "sound")?.guide, "music-and-sound");
    const { createElement } = await import("react");
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { RoomProvider } = await import("../../state/view.ts");
    const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
    const { Library } = await import("../sound/music/Library.tsx");
    const store = createStore(() => ({ view: room({ members: { dm1: member("dm1", "dm") } }), you: { memberId: "dm1", role: "dm" }, roomId: "r1", sceneId: null, serverOffset: 0, connection: "open", pending: [], local: { selectedIds: [], multi: false } }));
    const html = renderToStaticMarkup(
      createElement(RoomScopeProvider, {
        scope: new RoomScope(),
        children: createElement(RoomProvider, {
          store: store as never,
          actions: { dispatch: () => 1, newId: () => "x" } as never,
          ui: {} as never,
          children: createElement(Library, { onOpenTrack: () => {} }),
        }),
      }),
    );
    assert.match(html, /data-music-library=""/);
    assert.deepEqual([...html.matchAll(/<a [^>]*>/g)].map((m) => m[0]), []);
  });

  test("every image is in the guide's folder, every file there is shown, and each has the size the page gives it", () => {
    const files = readdirSync(new URL("dm-guide/", DOCS)).filter((f) => !f.startsWith("."));
    const named = IMAGES.map((src) => guideImageName(src));
    assert.ok(named.every((n) => n !== null), `outside dm-guide/: ${IMAGES.filter((src) => !guideImageName(src)).join(", ")}`);
    assert.deepEqual([...new Set(named)].sort(), [...files].sort());
    for (const file of files) {
      assert.deepEqual(sniffImage(readFileSync(new URL(`dm-guide/${file}`, DOCS))), { type: "image/webp", ...guideImageSize(file) }, file);
    }
  });

  test("an image path outside the guide's folder is never mapped", () => {
    assert.equal(guideImageName("dm-guide/fog.webp"), "fog.webp");
    assert.equal(guideImageName("dm-guide/../secret.webp"), null);
    assert.equal(guideImageName("other/fog.webp"), null);
    assert.equal(guideImageName("dm-guide/fog.png"), null);
    assert.equal(startImageName("quick-start/player-turn.webp"), "player-turn.webp");
    for (const src of ["quick-start/../player-turn.webp", "dm-guide/fog.webp", "quick-start/player-turn.png"]) assert.equal(startImageName(src), null, src);
  });
});

test("the way into the guide at a panel's foot is a Go in the text's color with the sign for a new tab", () => {
  const tagOf = (markup: string) => /<a[^>]*>/.exec(markup)?.[0] ?? "";
  const foot = renderToStaticMarkup(createElement(PanelGuideLink, { section: "scenes", panel: "Scenes" }));
  assert.ok(tagOf(foot).includes(`href="${guideHref("scenes")}"`) && tagOf(foot).includes('aria-label="Guide, Scenes in the DM guide (opens in a new tab)"') && tagOf(foot).includes('target="_blank"'), foot);
  assert.match(tagOf(foot), /data-kind="go"/);
  assert.doesNotMatch(tagOf(foot), /underline|color:[^;"]*accent/);
  assert.match(foot, /<svg/);
});

test("an empty panel's way into the quick starts opens a new tab at a section the page has, the link alone underlined", () => {
  const links = [
    { markup: renderToStaticMarkup(createElement(QuickStartLink, {})), doc: STARTS.dm, section: null, says: "New here? Start with the DM quick start (opens in a new tab)." },
    { markup: renderToStaticMarkup(createElement(QuickStartLink, { section: "the-fight" })), doc: STARTS.dm, section: "the-fight", says: "New here? Start with the DM quick start (opens in a new tab)." },
    { markup: renderToStaticMarkup(createElement(YourTurnLink)), doc: STARTS.player, section: "your-turn", says: "New here? See how a turn goes (opens in a new tab)." },
  ];
  for (const { markup, doc, section, says } of links) {
    const tag = /<a[^>]*>/.exec(markup)?.[0] ?? "";
    assert.ok(tag.includes(`href="${doc.path}${section ? `#${section}` : ""}"`) && tag.includes('target="_blank"') && tag.includes("underline"), markup);
    assert.equal(markup.replace(/<[^>]*>/g, ""), says);
    const ids = parseDoc(readFileSync(new URL(doc.file, DOCS), "utf8")).flatMap((b) => (b.kind === "heading" ? [b.id] : []));
    assert.ok(section === null || ids.includes(section), `${doc.file} has #${section}`);
  }
});
