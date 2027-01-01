import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { parseSync } from "vite";
import { clientSources } from "../features/modules/controlSites.ts";

/*
 * Entering a number box selects its number by markup alone (numberEntry.ts), so a box that holds a number and does not say
 * so is a box where "24" typed into "10" makes "2410". Nothing else would show it: the box looks and saves as it should.
 * The source is read for boxes that show signs of holding a number and carry no mark.
 */

type Node = { type: string; start: number; end: number; [key: string]: unknown };
const isNode = (v: unknown): v is Node => typeof v === "object" && v !== null && typeof (v as { type?: unknown }).type === "string";

/** The tags that draw a text box and pass their attributes to it. */
const BOXES = new Set(["input", "Input", "Field", "Type", "TypeAlone"]);
const TEXT_TYPES = new Set(["text", "search", "tel"]);
const DIGIT_KEYPADS = new Set(["numeric", "decimal"]);
/** What the app reads a typed number with. */
const PARSERS = new Set(["Number", "parseBonus", "knownOrTyped", "numberCommit"]);
const MARKS = ["number", "data-number", "data-entry"];
/** A placeholder that is a number and nothing else, such as "+0". */
const NUMBER_PLACEHOLDER = /^[+\-−]?\d+(\.\d+)?$/;
/** And one with a sign, whose box takes a number below 0 too. */
const SIGNED_PLACEHOLDER = /^[+\-−]\d/;

function each(node: Node, visit: (n: Node) => void): void {
  visit(node);
  for (const child of Object.values(node).flat()) if (isNode(child)) each(child, visit);
}

/** An attribute's value: a string where it is written out, the expression where it is worked out, and null where there is none. */
function attribute(tag: Node, name: string): string | Node | null {
  const attr = (tag.attributes as Node[]).find((a) => a.type === "JSXAttribute" && (a.name as Node).name === name);
  if (!attr) return null;
  // A bare attribute, such as `number`.
  if (!isNode(attr.value)) return "";
  const value = attr.value.type === "JSXExpressionContainer" ? (attr.value.expression as Node) : attr.value;
  return value.type === "Literal" && typeof value.value === "string" ? value.value : value;
}

/** The names and member chains an expression reads, as written: `inputs.bonus ?? ""` reads `inputs.bonus`. */
function reads(expr: Node, code: string): Set<string> {
  const out = new Set<string>();
  const visit = (n: Node) => {
    if (n.type === "Identifier" || n.type === "MemberExpression") return void out.add(code.slice(n.start, n.end).replace(/\s+/g, ""));
    for (const child of Object.values(n).flat()) if (isNode(child)) visit(child);
  };
  visit(expr);
  return out;
}

/** The arguments of every parser called inside `node`. */
function parsed(node: Node): Node[] {
  const out: Node[] = [];
  each(node, (n) => {
    if (n.type === "CallExpression" && (n.callee as Node).type === "Identifier" && PARSERS.has((n.callee as { name?: string }).name ?? "")) out.push(...(n.arguments as Node[]));
  });
  return out;
}

/** Every box in a file that holds a number and does not say so, and why the scan thinks so. */
function unmarked(file: string, code: string): { found: string[]; boxes: number } {
  const result = parseSync(file, code);
  assert.deepEqual(result.errors, [], `${file} parses`);
  const found: string[] = [];
  let boxes = 0;
  for (const component of (result.program as unknown as { body: Node[] }).body) {
    const tags: Node[] = [];
    each(component, (n) => {
      if (n.type === "JSXOpeningElement" && (n.name as Node).type === "JSXIdentifier") tags.push(n);
    });
    for (const tag of tags) {
      const name = (tag.name as unknown as { name: string }).name;
      const add = (why: string) => found.push(`${file}:${code.slice(0, tag.start).split("\n").length} <${name}> ${why}`);
      const type = attribute(tag, "type");
      if (type === "number" || (isNode(type) && /["']number["']/.test(code.slice(type.start, type.end)))) add('is type="number", which has no selection to set: use the number prop, or inputMode or data-number');
      const mark = MARKS.some((m) => attribute(tag, m) !== null);
      if (name === "TextField") {
        const commit = attribute(tag, "onCommit");
        if (!mark && isNode(commit) && parsed(commit).length > 0) add("commits a number: give it the number prop");
        continue;
      }
      if (!BOXES.has(name) || (typeof type === "string" && !TEXT_TYPES.has(type))) continue;
      boxes++;
      const keypad = attribute(tag, "inputMode");
      const digits = attribute(tag, "number") !== null || (typeof keypad === "string" && DIGIT_KEYPADS.has(keypad));
      const signed = attribute(tag, "placeholder");
      if (digits && typeof signed === "string" && SIGNED_PLACEHOLDER.test(signed)) add(`shows ${signed} while empty and asks for the digit keypad, which has no minus on a phone: say data-number instead`);
      if (mark || (typeof keypad === "string" && DIGIT_KEYPADS.has(keypad))) continue;
      const placeholder = attribute(tag, "placeholder");
      const value = attribute(tag, "value");
      const shows = isNode(value) ? reads(value, code) : new Set<string>();
      const parsesIt = parsed(tag).length > 0 || parsed(component).some((arg) => [...reads(arg, code)].some((read) => shows.has(read)));
      if (isNode(keypad)) add("picks its keypad: say data-number, or data-entry for an amount that keeps its caret");
      else if (typeof placeholder === "string" && NUMBER_PLACEHOLDER.test(placeholder)) add(`shows ${placeholder} while empty: say data-number`);
      else if (parsesIt) add("has its text read as a number: say data-number, or data-entry for an amount that keeps its caret");
    }
  }
  return { found, boxes };
}

const scan = (jsx: string) => unmarked("client/made.tsx", jsx).found;

test("every box in the app that holds a number says so", () => {
  const sources = clientSources();
  const read = sources.files.map((file) => unmarked(file, sources.read(file)!));
  assert.ok(read.reduce((n, r) => n + r.boxes, 0) > 80, "the scan reads the app's boxes");
  assert.deepEqual(read.flatMap((r) => r.found), []);
});

describe("the scan finds", () => {
  test('any type="number"', () => {
    assert.equal(scan('const A = () => <Input type="number" inputMode="numeric" />;').length, 1);
    assert.equal(scan('const A = (p) => <input type={p.digits ? "number" : "text"} data-number="" />;').length, 1);
    assert.equal(scan('const A = () => <Box type="number" />;').length, 1, "a wrapper passes it on");
  });

  test("a box whose own component reads its text as a number", () => {
    assert.equal(scan("function A() { const typed = parseBonus(text); return <Input value={text} />; }").length, 1);
    assert.equal(scan('function A() { const typed = knownOrTyped(known, inputs.bonus, true); return <Field label="Bonus" value={inputs.bonus ?? ""} />; }').length, 1);
    assert.equal(scan("const A = () => <input value={text} onChange={(e) => set(Number(e.target.value))} />;").length, 1);
    assert.equal(scan('const A = (p) => { numberCommit(draft, p); return <input type="text" value={draft} />; };').length, 1);
  });

  test('a box that shows a number while empty, whoever reads its text', () => {
    assert.equal(scan('const A = (p) => <Input value={p.value} placeholder="+0" onChange={p.onChange} />;').length, 1);
    assert.equal(scan('const A = (p) => <Input value={p.value} placeholder="10" />;').length, 1);
  });

  test("a box that picks its keypad", () => {
    assert.equal(scan('const A = (p) => <Input value={p.text} inputMode={p.min < 0 ? "text" : "numeric"} />;').length, 1);
  });

  test("a signed number on the digit keypad, which has no minus", () => {
    for (const keypad of ["number", 'inputMode="numeric"', 'inputMode="decimal" data-number=""']) assert.equal(scan(`const A = (p) => <Input value={p.text} placeholder="+3" ${keypad} />;`).length, 1, keypad);
    assert.deepEqual(scan('const A = (p) => <Input value={p.text} placeholder="+3" data-number="" />;'), []);
  });

  test("a TextField that commits a number", () => {
    assert.equal(scan("const A = (p) => <TextField value={p.value} onCommit={(v) => p.onCommit(Number(v) * 2)} />;").length, 1);
  });
});

describe("the scan passes", () => {
  test("a box with a mark or a digit keypad", () => {
    for (const mark of ["number", 'data-number=""', 'data-entry=""', 'inputMode="numeric"', 'inputMode="decimal"']) {
      assert.deepEqual(scan(`function A() { const n = Number(text); return <Input value={text} placeholder="10" ${mark} />; }`), [], mark);
    }
    assert.deepEqual(scan("const A = (p) => <TextField number value={p.value} onCommit={(v) => p.onCommit(Number(v))} />;"), []);
  });

  test("a slider, a select and a checkbox that read a number", () => {
    assert.deepEqual(scan('const A = () => <input type="range" value={v} onChange={(e) => set(Number(e.target.value))} />;'), []);
    assert.deepEqual(scan("const A = () => <Select value={v} onChange={(e) => set(Number(e.target.value))} />;"), []);
    assert.deepEqual(scan('const A = () => <input type="checkbox" value={v} onChange={() => set(Number(v))} />;'), []);
  });

  test("text beside a number, and a placeholder with words", () => {
    assert.deepEqual(scan('function A() { const typed = parseBonus(inputs.bonus); return <Input value={inputs.extra} placeholder="+1d4" />; }'), []);
    assert.deepEqual(scan('const A = () => <TextField value={name} placeholder="1/4" onCommit={(v) => set(v.trim())} />;'), []);
    assert.deepEqual(scan('const A = () => <Input value={query} type="search" placeholder="Add: goblin, cr 1-5" />;'), []);
  });
});
