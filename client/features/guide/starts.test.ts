import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { inlineText, keyChord, type Block, type Inline } from "../../components/markdown.ts";
import { DEFAULT_KEYS, keyText } from "../../state/shortcuts.ts";
import { typedRolls } from "../dice/logic.ts";
import { nameGivesSize } from "../grid/findGrid.ts";
import { parseHpInput } from "../tokens/hpInput.ts";
import { sniffImage } from "../uvtt/image.ts";
import { DOCS, STARTS, type StartDoc } from "./docs.ts";
import { docImageName, START_IMAGE_SIZE } from "./guide.ts";
import { parseDoc } from "./parseDoc.ts";
import { drawn, NAMED, QUOTED, wordsIn, type NamedWord, type SourceWords } from "./startWords.testutil.ts";

/*
 * The DM quick start and the player guide, held to the app. They name
 * controls by the words on them, and a reader who cannot find a button the
 * page names is lost, so each name is tied to the file that draws it
 * (startWords.testutil.ts). e2e/fe-start.e2e.ts follows the steps.
 */

const DOCS_DIR = new URL("../../../docs/", import.meta.url);
const CLIENT = new URL("../../", import.meta.url);
const STARTING: readonly StartDoc[] = ["dm", "player"];

const source = (file: string) => readFileSync(new URL(file, DOCS_DIR), "utf8");
const TEXT: Record<StartDoc, string> = { dm: source(STARTS.dm.file), player: source(STARTS.player.file) };
/** The page's prose alone, without its pictures' lines. */
const PROSE: Record<StartDoc, string> = { dm: prose(TEXT.dm), player: prose(TEXT.player) };
const BLOCKS: Record<StartDoc, Block[]> = { dm: parseDoc(TEXT.dm), player: parseDoc(TEXT.player) };

function prose(text: string): string {
  return text.replace(/^!\[.*$/gm, "");
}

const files = new Map<string, SourceWords[]>();
function wordsOf(file: string): SourceWords[] {
  const words = files.get(file) ?? wordsIn(file, readFileSync(new URL(file, CLIENT), "utf8"));
  files.set(file, words);
  return words;
}

function inlines(blocks: readonly Block[]): Inline[] {
  return blocks.flatMap((b) => (b.kind === "heading" || b.kind === "paragraph" ? b.content : b.kind === "list" ? b.items.flat() : []));
}

function all<K extends Inline["kind"]>(nodes: readonly Inline[], kind: K): Extract<Inline, { kind: K }>[] {
  return nodes.flatMap((n) => [...(n.kind === kind ? [n as Extract<Inline, { kind: K }>] : []), ...("children" in n ? all(n.children, kind) : [])]);
}

const literal = (text: string) => text.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");
const unique = (list: readonly string[]) => [...new Set(list)].sort();
const ofDoc = (words: readonly NamedWord[], doc: StartDoc) => words.filter((w) => w.doc === doc);

/** What is wrong with how a page names a word, or null. `in` is the page's text. */
function problem(word: NamedWord, words: readonly SourceWords[], text: string): string | null {
  const how = drawn(word, words);
  const what = `${STARTS[word.doc].file} names "${word.says}"`;
  if (how === "missing") return `${what}, which ${word.file} no longer says`;
  if (how === "spoken" && !word.icon) return `${what}, which ${word.file} only says to a screen reader or in a tooltip: describe its icon`;
  const sentences = text.split(/(?<=[.:])\s/);
  if (word.icon && !sentences.some((s) => s.includes(`**${word.says}**`) && s.includes(word.icon!))) return `${what} without its look, "${word.icon}", in the same sentence`;
  return null;
}

describe("the quick starts' words are the app's", () => {
  test("every bold name has a row, and every row a name in its page", () => {
    for (const doc of STARTING) {
      assert.deepEqual(unique(all(inlines(BLOCKS[doc]), "bold").map((n) => inlineText(n.children))), unique(ofDoc(NAMED, doc).map((w) => w.says)), STARTS[doc].file);
    }
  });

  test("each name is drawn by its file, and one drawn as an icon alone is described", () => {
    assert.deepEqual(NAMED.map((w) => problem(w, wordsOf(w.file), TEXT[w.doc])).filter((p) => p !== null), []);
  });

  test("what the pages quote is what the app says", () => {
    for (const doc of STARTING) {
      assert.deepEqual(unique([...PROSE[doc].matchAll(/"([^"]+)"/g)].map((m) => m[1]!)), unique(ofDoc(QUOTED, doc).map((w) => w.says)), STARTS[doc].file);
    }
    for (const word of QUOTED) assert.equal(drawn(word, wordsOf(word.file)), "drawn", `"${word.says}" in ${word.file}`);
  });

  test("each key is its control's default, in brackets after the control's name", () => {
    /** The sheet of every key has no button beside its key. */
    const SHEET = keyText("sheet", DEFAULT_KEYS);
    for (const doc of STARTING) {
      // Enter ends a step that says to press it, or stands beside a button it presses from the field next to it. On a button that a tap has just pressed, such as a die, it would press that one again.
      const byEnter = new Set(ofDoc(NAMED, doc).filter((w) => w.enter).map((w) => w.says));
      for (const at of TEXT[doc].matchAll(/`Enter`/g)) {
        const before = TEXT[doc].slice(0, at.index);
        const named = /\*\*([^*]+)\*\* \($/.exec(before)?.[1];
        assert.ok(before.endsWith("press ") || (named !== undefined && byEnter.has(named)), `${STARTS[doc].file}: Enter after "${before.slice(-40)}"`);
      }
      const named = ofDoc(NAMED, doc).filter((w) => w.key !== undefined);
      for (const word of named) {
        const key = keyText(word.key!, DEFAULT_KEYS);
        const at = new RegExp(`\\*\\*${literal(word.says)}\\*\\* \\((?:[^)]*, or )?\`${literal(key)}\`\\)`);
        assert.match(TEXT[doc], at, `${STARTS[doc].file}: ${word.says} and its key, ${key}`);
      }
      const known = new Set(["Enter", SHEET, ...named.map((w) => keyText(w.key!, DEFAULT_KEYS))]);
      const keys = all(inlines(BLOCKS[doc]), "code").map((n) => n.text);
      assert.deepEqual(keys.filter((k) => keyChord(k) && !known.has(k) && !/^\d$/.test(k)), [], `${STARTS[doc].file}: keys no row names`);
    }
  });

  test("what the pages have a reader type is taken by the field they type it in", () => {
    const typed = STARTING.flatMap((doc) => all(inlines(BLOCKS[doc]), "code").map((n) => n.text)).filter((t) => !keyChord(t) || t === "7");
    assert.deepEqual(unique(typed), ["1d20+5 Stealth", "7", "crypt_30x20.jpg"]);
    assert.deepEqual(parseHpInput("7", "damage"), { ok: true, change: { kind: "damage", amount: 7 }, summary: "7 damage" });
    assert.ok(typedRolls("1d20+5 Stealth").ok);
    assert.ok(nameGivesSize("crypt_30x20.jpg"));
  });

  test("a step names what the screen shows, never the device or a gesture", () => {
    for (const doc of STARTING) assert.deepEqual(PROSE[doc].match(/\bon (?:a|your) (?:phone|tablet|computer|laptop)\b|\bswip\w*/gi), null, STARTS[doc].file);
  });
});

describe("the quick starts' pages", () => {
  const anchors = new Map(DOCS.map((d) => [d.path, new Set(parseDoc(source(d.file)).flatMap((b) => (b.kind === "heading" && b.id ? [b.id] : [])))]));

  test("every link goes to a doc of the app, at a heading it has", () => {
    for (const doc of STARTING) {
      const links = all(inlines(BLOCKS[doc]), "link").map((n) => n.href);
      assert.equal(links.length, [...PROSE[doc].matchAll(/\]\(/g)].length, `${STARTS[doc].file}: a link that lost its address`);
      for (const href of links) {
        const [path = "", id] = href.split("#");
        assert.ok(anchors.has(path), href);
        assert.ok(id === undefined || anchors.get(path)!.has(id), href);
      }
    }
  });

  test("a page stays short: 900 words and three pictures at the most", () => {
    for (const doc of STARTING) {
      const words = TEXT[doc].split(/\s+/).filter((w) => w !== "").length;
      assert.ok(words <= 900, `${STARTS[doc].file} has ${words} words`);
      assert.ok(BLOCKS[doc].filter((b) => b.kind === "image").length <= 3, STARTS[doc].file);
    }
  });

  test("each picture is in docs/quick-start/ at its size, shown once, with no file there that nothing shows", () => {
    const folder = new URL("quick-start/", DOCS_DIR);
    const shown = STARTING.flatMap((doc) => BLOCKS[doc].flatMap((b) => (b.kind === "image" ? [b.src] : [])));
    const held = existsSync(folder) ? readdirSync(folder).filter((f) => !f.startsWith(".")) : [];
    assert.deepEqual(shown.map((src) => docImageName("quick-start", src)).sort(), held.sort());
    for (const file of held) assert.deepEqual(sniffImage(readFileSync(new URL(file, folder))), { type: "image/webp", ...START_IMAGE_SIZE }, file);
  });

  test("the DM's first five sections are its five steps", () => {
    const headings = BLOCKS.dm.flatMap((b) => (b.kind === "heading" ? [inlineText(b.content)] : []));
    assert.deepEqual(headings.slice(0, STARTS.dm.steps), ["The room", "The map", "The monsters", "The players", "The fight"]);
  });
});

describe("how a name is checked", () => {
  const word = (over: Partial<NamedWord> = {}): NamedWord => ({ doc: "dm", says: "Undo", file: "x.tsx", ...over });
  const inFile = (jsx: string) => wordsIn("x.tsx", `export const X = (n: number) => ${jsx};`);
  const PAGE = "Press **Undo** (the curved arrow). Then go on.";

  test("a renamed button, and words left only in a comment, are missing", () => {
    assert.equal(problem(word(), inFile("<Act>Undo</Act>"), PAGE), null);
    assert.match(problem(word(), inFile("<Act>Take back</Act>"), PAGE)!, /no longer says/);
    assert.match(problem(word(), inFile("/* Undo */ <Act>{/* Undo */}</Act>"), PAGE)!, /no longer says/);
  });

  test("words only a screen reader or a tooltip says need the icon's look in the sentence", () => {
    for (const jsx of ['<Act aria-label="Undo" />', '<Act title="Undo" />', '<IconButton label="Undo" />', '<Act aria-label={n ? "Undo" : "Redo"} />']) {
      assert.match(problem(word(), inFile(jsx), PAGE)!, /describe its icon/, jsx);
      assert.equal(problem(word({ icon: "the curved arrow" }), inFile(jsx), PAGE), null, jsx);
      assert.match(problem(word({ icon: "the bent arrow" }), inFile(jsx), PAGE)!, /without its look/, jsx);
    }
    assert.equal(problem(word(), inFile('<Part title="Undo" />'), PAGE), null);
  });

  test("a value inside the words has its place, and the words are the whole of them", () => {
    assert.equal(drawn({ says: "Place 3", as: "Place {}" }, inFile("<Act>{`Place ${n}`}</Act>")), "drawn");
    assert.equal(drawn({ says: "Place 3", as: "Place {}" }, inFile("<Act>Place {n}</Act>")), "drawn");
    assert.equal(drawn({ says: "Undo" }, inFile("<Act>Undo all</Act>")), "missing");
  });
});
