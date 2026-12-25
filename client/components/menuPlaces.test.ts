import assert from "node:assert/strict";
import path from "node:path";
import { describe, test } from "node:test";
import { parseSync } from "vite";
import { clientSources, type Sources } from "../features/modules/controlSites.ts";

/*
 * Menu reads the pop-up around it (Popover.tsx usePopoverContext) and throws
 * where there is none, such as in a phone's sheet that shows the same list.
 * Neither the types nor markup drawn at a computer's width show that, so the
 * source is read for each place that draws such a part: it stands in a
 * Popover there, or in one wherever the component holding it is drawn.
 */

type Node = { type: string; [key: string]: unknown };
const isNode = (v: unknown): v is Node => typeof v === "object" && v !== null && typeof (v as { type?: unknown }).type === "string";

/** One component drawn by another, both as `<file>#<name>`, and whether it stands in a Popover there. */
type Use = { of: string; by: string; inPopover: boolean };

function usesIn(file: string, code: string): { uses: Use[]; needy: string[] } {
  const body = (parseSync(file, code).program as unknown as { body: Node[] }).body;
  const from = new Map<string, string>();
  for (const stmt of body) {
    if (stmt.type !== "ImportDeclaration") continue;
    const spec = (stmt.source as unknown as { value: string }).value;
    if (!spec.startsWith(".")) continue;
    const target = path.posix.join(path.posix.dirname(file), spec);
    for (const s of stmt.specifiers as Node[]) if (s.type === "ImportSpecifier") from.set((s.local as unknown as { name: string }).name, `${target}#${(s.imported as unknown as { name: string }).name}`);
  }
  const uses: Use[] = [];
  const needy: string[] = [];
  const walk = (node: Node, by: string, inPopover: boolean): void => {
    let inside = inPopover;
    if (node.type === "JSXElement") {
      const tag = (node.openingElement as { name: { type: string; name?: string } }).name;
      if (tag.type === "JSXIdentifier" && /^[A-Z]/.test(tag.name!)) {
        uses.push({ of: from.get(tag.name!) ?? `${file}#${tag.name}`, by, inPopover });
        if (tag.name === "Popover") inside = true;
      }
    }
    if (node.type === "CallExpression" && (node.callee as { name?: string }).name === "usePopoverContext") needy.push(by);
    for (const child of Object.values(node).flat()) if (isNode(child)) walk(child, by, inside);
  };
  for (const stmt of body) {
    const declared = isNode(stmt.declaration) ? stmt.declaration : stmt;
    const parts = declared.type === "VariableDeclaration" ? (declared.declarations as Node[]) : [declared];
    for (const part of parts) walk(part, `${file}#${isNode(part.id) && part.id.type === "Identifier" ? (part.id as { name?: string }).name : "the module"}`, false);
  }
  return { uses, needy };
}

/** Each part that needs a pop-up and reaches a component nothing draws in one, as the way from the part up to it. */
function outside(sources: Sources): { ways: string[]; drawn: number } {
  const read = sources.files.map((file) => usesIn(file, sources.read(file) ?? ""));
  const uses = read.flatMap((r) => r.uses);
  const seeds = [...new Set(read.flatMap((r) => r.needy))];
  const ways: string[] = [];
  const climb = (of: string, way: readonly string[]) => {
    const here = [...way, of];
    const by = uses.filter((u) => u.of === of && !here.includes(u.by));
    if (by.length === 0) ways.push(here.join(" < "));
    for (const next of new Set(by.filter((u) => !u.inPopover).map((u) => u.by))) climb(next, here);
  };
  for (const seed of seeds) climb(seed, []);
  return { ways, drawn: uses.filter((u) => seeds.includes(u.of)).length };
}

const MENU = `export function Menu() { usePopoverContext(); return null; }`;
const files = (over: Record<string, string>): Sources => {
  const all: Record<string, string> = { "client/Menu.tsx": MENU, ...over };
  return { files: Object.keys(all), read: (file) => all[file] };
};

describe("a menu stands in a pop-up", () => {
  test("wherever the app draws one", () => {
    const { ways, drawn } = outside(clientSources());
    assert.ok(drawn >= 10, `the scan finds the app's menus, ${drawn} of them`);
    assert.deepEqual(ways, []);
  });

  test("the scan finds a menu that a sheet shares with a pop-up, and only by the sheet's way", () => {
    const shared = files({
      "client/a.tsx": `
        import { Menu } from "./Menu.tsx";
        const List = () => <Menu />;
        const Wide = () => <Popover><div><List /></div></Popover>;
        const Phone = () => <SheetDialog><List /></SheetDialog>;
        export const Pick = () => (wide ? <Wide /> : <Phone />);`,
    });
    assert.deepEqual(outside(shared).ways, ["client/Menu.tsx#Menu < client/a.tsx#List < client/a.tsx#Phone < client/a.tsx#Pick"]);
  });

  test("and lets a menu in a component of its own be, as long as each place that draws it is a pop-up", () => {
    const own = files({
      "client/a.tsx": `import { Menu } from "./Menu.tsx";\nexport function List() { return <Menu />; }`,
      "client/b.tsx": `import { List as Names } from "./a.tsx";\nexport const Bar = () => <Popover><Names /></Popover>;`,
    });
    assert.deepEqual(outside(own).ways, []);
  });
});
