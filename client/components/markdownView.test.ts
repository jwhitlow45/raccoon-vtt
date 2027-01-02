import "./testing/register.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import type { SrdMonster } from "#shared/srd/monsters.ts";
import { RULES_TEXT } from "#shared/srd/rules-text.ts";
import { parseMarkdown } from "#core/client/markdown.ts";

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { Markdown, MarkdownBlocks } = await import("./Markdown.tsx");

const MONSTERS = JSON.parse(readFileSync(new URL("../../shared/srd/monsters.json", import.meta.url), "utf8")) as SrdMonster[];

/**
 * A stat block and a journal page that use every block and inline kind,
 * with the markup the renderer drew for them before the guide got a look
 * of its own. The guide's look sits behind `guide`, so these stay
 * identical.
 */
const GOLDEN = JSON.parse(readFileSync(new URL("markdown.golden.json", import.meta.url), "utf8")) as { name: string; text: string; journal: boolean; html: string }[];

const html = (props: Parameters<typeof Markdown>[0]) => renderToStaticMarkup(createElement(Markdown, props));

/** Text in the guide's look, drawn as the guide's page draws it. */
const guided = (text: string, image?: Parameters<typeof MarkdownBlocks>[0]["image"]) =>
  renderToStaticMarkup(createElement(MarkdownBlocks, { blocks: parseMarkdown(text, { guide: true }), guide: true, ...(image ? { image } : {}) }));

/** What only the guide's look draws: steps, keycaps, figures and callouts. */
const GUIDE_ONLY = ['role="list"', "<kbd", "<figure", 'role="note"'];

describe("the Markdown renderer", () => {
  test("a stat block and a journal page render exactly as before the guide's look", () => {
    assert.equal(GOLDEN.length, 2);
    for (const c of GOLDEN) {
      // If a change to them is meant, the golden file takes the new markup.
      assert.equal(html({ text: c.text, journal: c.journal }), c.html, c.name);
    }
  });

  test("no SRD stat block or rules text draws any of the guide's look", () => {
    const texts = [...MONSTERS.map((m) => m.statBlock), ...Object.values(RULES_TEXT.conditions).map((r) => r.text)];
    for (const text of texts) {
      const markup = html({ text });
      for (const mark of GUIDE_ONLY) assert.ok(!markup.includes(mark), mark);
    }
  });

  test("the guide draws numbered lists as steps that keep their numbers and list role", () => {
    const markup = guided("3. Pick **Fog**.\n4. Press `F`.");
    assert.match(markup, /<ol role="list" start="3"/);
    assert.deepEqual([...markup.matchAll(/<span style="width:26px;[^"]*">(\d+)<\/span>/g)].map((m) => m[1]), ["3", "4"]);
    // The line between the discs is decoration.
    assert.equal([...markup.matchAll(/<span aria-hidden="true" style="position:absolute/g)].length, 1);
  });

  test("the guide draws keys as keycaps, a chord as keys inside one key, and other code as code", () => {
    const markup = guided("Press `N`, `Ctrl+Shift+Z` or type `goblin`.");
    assert.match(markup, /<kbd style="[^"]*">N<\/kbd>/);
    assert.match(markup, /<kbd style="font-family:inherit;white-space:nowrap"><span><kbd [^>]*>Ctrl<\/kbd><\/span><span>\+<kbd [^>]*>Shift<\/kbd><\/span><span>\+<kbd [^>]*>Z<\/kbd><\/span><\/kbd>/);
    assert.match(markup, /<code [^>]*>goblin<\/code>/);
  });

  test("the guide frames a known image as a figure with its size and a caption for the eye", () => {
    const image = (src: string) => (src === "dm-guide/fog.webp" ? { url: "/assets/fog-1.webp", width: 1280, height: 800 } : null);
    const markup = guided("![The Fog tool.](dm-guide/fog.webp)\n\n![Unknown.](dm-guide/nope.webp)", image);
    assert.match(markup, /<figure /);
    assert.match(markup, /<img src="\/assets\/fog-1.webp" alt="The Fog tool." width="1280" height="800" loading="lazy"/);
    assert.match(markup, /<figcaption aria-hidden="true"[^>]*>The Fog tool.<\/figcaption>/);
    assert.ok(!markup.includes("Unknown."), "an image the page does not know is left out");
    // The loading line waits out the shared delay, so a quick picture never flashes it, and nothing says it failed before it has.
    assert.ok(!markup.includes("Loading the picture"), "no loading line on the first draw");
    assert.ok(!markup.includes("did not load"), "no failure line on the first draw");
    // The frame is what the loading and failure lines are placed over.
    assert.match(markup, /<figure [^>]*><div style="position:relative;padding:8px;/);
  });

  test("a picture of part of a phone's screen is drawn as wide as a phone, and loads with the page where the page asks", () => {
    const part = { url: "/assets/part-1.webp", width: 780, height: 760 };
    const draw = (image: typeof part & { phone?: boolean; eager?: boolean }) => guided("![Part of a phone.](a.webp)", () => image);
    assert.match(draw({ ...part, phone: true, eager: true }), /width="780" height="760" loading="eager"[^>]*max-width:300px/);
    assert.match(draw(part), /loading="lazy"[^>]*max-width:780px/);
  });

  test("a link to another doc opens in the same tab, and one out of the app in a new one", () => {
    const docs = new Map([["dm-guide.md", "/docs/dm-guide"]]);
    const draw = (text: string) => renderToStaticMarkup(createElement(MarkdownBlocks, { blocks: parseMarkdown(text, { guide: true, docs }), guide: true }));
    assert.match(draw("[Fog](dm-guide.md#fog)"), /<a href="\/docs\/dm-guide#fog" style="[^"]*">Fog<\/a>/);
    assert.match(draw("[the SRD](https://example.com/srd)"), /<a href="https:\/\/example.com\/srd" target="_blank" rel="noopener noreferrer"/);
  });

  test("a guide's subsection takes the level the page asks for, inside a callout too", () => {
    const blocks = parseMarkdown("### Before the session\n\n> [!NOTE]\n> ### Inside\n> Text.", { guide: true });
    const tags = (markup: string) => [...markup.matchAll(/<(h\d) /g)].map((m) => m[1]);
    assert.deepEqual(tags(renderToStaticMarkup(createElement(MarkdownBlocks, { blocks, guide: true }))), ["h4", "h4"]);
    assert.deepEqual(tags(renderToStaticMarkup(createElement(MarkdownBlocks, { blocks, guide: true, subheading: "h3" }))), ["h3", "h3"]);
  });

  test("the guide draws an alert as a labelled note, and a bold line alone as a label", () => {
    const markup = guided("> [!TIP]\n> Undo takes it back.\n\n> [!NOTE]\n> Hidden means two things.\n\n**Building it**\n\n**Bold** then text.");
    const notes = [...markup.matchAll(/<div role="note"[^>]*><p [^>]*>(\w+)<\/p><p [^>]*>([^<]*)<\/p><\/div>/g)].map((m) => [m[1], m[2]]);
    assert.deepEqual(notes, [
      ["Tip", "Undo takes it back."],
      ["Note", "Hidden means two things."],
    ]);
    assert.match(markup, /<p style="[^"]*text-transform:uppercase[^"]*">Building it<\/p>/);
    assert.match(markup, /<p style="[^"]*max-width:34em[^"]*"><strong>Bold<\/strong> then text.<\/p>/);
  });
});
