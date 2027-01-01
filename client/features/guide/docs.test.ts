import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { parseRoute } from "../../lib/router.ts";
import { inlineText, type Inline } from "../../components/markdown.ts";
import { DOCS, DOCS_PATH, STARTS } from "./docs.ts";
import { GUIDE_PATH } from "./guide.ts";
import { parseDoc } from "./parseDoc.ts";

const SOURCES = new URL("../../../docs/", import.meta.url);

describe("the Docs page's list", () => {
  test("/docs is the Docs page, with or without a trailing slash, in production builds too", () => {
    assert.equal(DOCS_PATH, "/docs");
    assert.deepEqual(parseRoute("/docs", { dev: false }), { name: "docs" });
    assert.deepEqual(parseRoute("/docs/", { dev: false }), { name: "docs" });
    assert.deepEqual(parseRoute("/docs/other", { dev: false }), { name: "notFound" });
  });

  test("the quick starts come before the DM guide, the DM's first", () => {
    assert.deepEqual(
      DOCS.map((d) => [d.path, d.title]),
      [
        ["/docs/dm-quick-start", "DM quick start"],
        ["/docs/player-guide", "Player guide"],
        [GUIDE_PATH, "DM guide"],
      ],
    );
    for (const doc of ["dm", "player"] as const) {
      for (const path of [STARTS[doc].path, `${STARTS[doc].path}/`]) assert.deepEqual(parseRoute(path, { dev: false }), { name: "start", doc }, path);
    }
  });

  test("every entry has a title, a one-line description, and a path that is a page of the app", () => {
    const paths = new Set<string>();
    for (const doc of DOCS) {
      assert.ok(doc.title.trim() !== "", doc.path);
      assert.ok(doc.description.trim() !== "" && !doc.description.includes("\n"), doc.path);
      assert.ok(doc.path.startsWith("/docs/"), doc.path);
      assert.notEqual(parseRoute(doc.path, { dev: false }).name, "notFound", doc.path);
      assert.ok(!paths.has(doc.path), `${doc.path} is listed once`);
      paths.add(doc.path);
    }
  });

  test("each doc's file is in docs/ under its own title, which its page shows as the heading and drops from the text", () => {
    for (const doc of DOCS) {
      const source = readFileSync(new URL(doc.file, SOURCES), "utf8");
      assert.ok(source.startsWith(`# ${doc.title}\n`), doc.file);
      assert.notEqual(parseDoc(source)[0]?.kind, "heading", doc.file);
    }
  });

  test("a link to another doc goes to its page, at its heading, and one to any other file keeps only its text", () => {
    const link = (to: string): Inline => {
      const [block] = parseDoc(`# Title\n\n[x](${to})`);
      assert.ok(block?.kind === "paragraph");
      assert.equal(inlineText(block.content), "x", to);
      return block.content[0]!;
    };
    for (const doc of DOCS) {
      assert.deepEqual(link(doc.file), { kind: "link", href: doc.path, children: [{ kind: "text", text: "x" }] });
      assert.deepEqual(link(`${doc.file}#fog`), { kind: "link", href: `${doc.path}#fog`, children: [{ kind: "text", text: "x" }] });
    }
    for (const to of ["../FEATURES.md", "self-hosting.md", "dm-guide.md/../x", "dm-guide.md?x", "dm-guide.md#", "./dm-guide.md", "/docs/dm-guide", "//evil.example/dm-guide.md", "javascript:dm-guide.md"]) {
      assert.deepEqual(link(to), { kind: "text", text: "x" }, to);
    }
  });
});
