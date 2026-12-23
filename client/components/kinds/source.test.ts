import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { clientFiles, stripComments, type SourceFile } from "../../../scripts/style-drift.ts";

/*
 * What the types can't hold about the kinds, read from the source:
 *
 * - No screen gives one a look. A kind's props leave `style` and `className`
 *   out, and Press and the fields drop what a spread carries in (look.ts
 *   `lookless`), so one that is written out would do nothing.
 * - A Main stands at most once in a card or a sheet, or it is not the main.
 *   The source shows that only within one component, so that is what is
 *   held. Two in one ActionRow are two steps, and its `turn` makes one of
 *   them solid. Some that stand apart may trade the solid look, where the
 *   expressions themselves show that no two are ever true at once: one is
 *   the other's opposite (`solid={!heal}` and `solid={heal}`), or each names
 *   its own value of one choice (`solid={way === "heal"}`).
 * - The eye says that players see something, or stop seeing it. A control
 *   that wears it for less teaches people to read past it. A kind wears it
 *   through `players`. The icon by its name stays where it stood before the
 *   kinds, until that screen moves onto them, and nowhere new.
 */

/** What index.ts exports that is a control. */
const CONTROLS = ["Main", "Act", "ActFile", "Remove", "RemoveStep", "RemoveDialog", "Leave", "Add", "Open", "OpenLine", "Fold", "Go", "GoRow", "GoLink", "SwitchView", "ChooseOne", "ChooseLong", "ChooseCards", "PickAny", "Pill", "TurnOn", "TurnOnInBar", "TurnOnMark", "TickBox", "Type", "TypeAlone", "TypeLong", "FillIn", "Step"];
const TAGS = new RegExp(`<(${CONTROLS.join("|")})(?=[\\s>/])`, "g");

/** From a tag's `<` to its `>`: braces and quotes inside it can hold one of their own. */
function openingTag(text: string, at: number): string {
  let depth = 0;
  let quote = "";
  for (let i = at; i < text.length; i++) {
    const c = text[i]!;
    if (quote) {
      if (c === quote) quote = "";
    } else if (c === '"' || (depth > 0 && (c === "'" || c === "`"))) quote = c;
    else if (c === "{") depth++;
    else if (c === "}") depth--;
    else if (c === ">" && depth === 0) return text.slice(at, i + 1);
  }
  return text.slice(at);
}

/** The attributes a tag itself has, without what stands inside their braces. */
function attributes(tag: string): string {
  let depth = 0;
  return [...tag].reduce((out, c) => {
    if (c === "}") depth--;
    const kept = depth === 0 ? out + c : out;
    if (c === "{") depth++;
    return kept;
  }, "");
}

function usesKinds(file: SourceFile): boolean {
  return /from "[^"]*\/kinds\/index\.ts"/.test(file.text);
}

function styled(file: SourceFile): string[] {
  if (!usesKinds(file)) return [];
  const text = stripComments(file.text);
  return [...text.matchAll(TAGS)].filter((m) => /\s(?:style|className)=/.test(attributes(openingTag(text, m.index)))).map((m) => `${file.path}: ${m[1]}`);
}

/** What makes a Main solid: an expression, or "true" for one that always is. */
function solidBy(tag: string): string {
  const own = /\ssolid(?:=\{([^{}]*)\})?(?=[\s/>])/.exec(tag);
  return own?.[1]?.trim() ?? "true";
}

/** A plain name or path. Put before more than that, "!" would deny its first part alone. */
const NAME = /^[\w.]+$/;
const denies = (a: string, b: string): boolean => a === `!(${b})` || (NAME.test(b) && a === `!${b}`);

/** `way === "heal"`: the choice it reads, and the value it stands for. */
const VALUE = /^([\w.]+) === ("[^"]*"|\d+)$/;

/** Whether two expressions can never both be true, as far as their own words show it. */
function exclude(a: string, b: string): boolean {
  const [x, y] = [VALUE.exec(a), VALUE.exec(b)];
  return denies(a, b) || denies(b, a) || (x !== null && y !== null && x[1] === y[1] && x[2] !== y[2]);
}

/** Mains drawn at once by one component: those of one `return`, where a row of two counts as one, and so do some that trade the solid look. */
function extraMains(file: SourceFile): string[] {
  if (!usesKinds(file)) return [];
  const text = stripComments(file.text);
  return text.split(/^(?:export )?(?:default )?(?:function|const) /m).flatMap((component) => {
    const name = /^\w+/.exec(component)?.[0] ?? "?";
    return component.split(/\breturn\b/).flatMap((drawn) => {
      const pairs = drawn.replace(/\bmain=\{\[[\s\S]*?\]\}/g, "<Main />").replace(/<Main(?=[\s>])(?:(?!<Main)[\s\S])*?\)\s*:\s*\(?\s*(?=<Main[\s>])/g, "");
      const by = [...pairs.matchAll(/<Main(?=[\s>])/g)].map((m) => solidBy(openingTag(pairs, m.index))).filter((e) => e !== "false");
      const trade = by.every((a, i) => by.slice(i + 1).every((b) => exclude(a, b)));
      return by.length > 1 && !trade ? [`${file.path}: ${name}`] : [];
    });
  });
}

/** Only in a component: a list of search entries names icons too, and none of them is a control. */
const EYE = /\b(?:name|icon|players)\s*[:=]\s*(?:\{[^{}]*?)?"(?:shown|hidden)"/g;

/** The files that draw an eye by its icon's name, with how many. A screen that moves onto the kinds takes its line out. */
const EYES: Readonly<Record<string, number>> = {
  "client/canvas/TokenActionBar.tsx": 2,
  "client/features/areas/AreaOptions.tsx": 3,
  "client/features/builder/stamps/StampOptions.tsx": 1,
  "client/features/dice/Roller.tsx": 1,
  "client/features/drawings/DrawTool.tsx": 1,
  "client/features/encounter/Row.tsx": 2,
  "client/features/handouts/HandoutsSection.tsx": 3,
  "client/features/journal/JournalPanel.tsx": 1,
  "client/features/measure/RulerTool.tsx": 1,
  "client/features/modules/FeaturesPage.tsx": 1,
  "client/features/pins/PinTool.tsx": 1,
  // The tools' options bars have buttons of their own, and each one that hides from players wears the eye.
  "client/features/tokens/placeTool.tsx": 1,
  "client/pages/ChipMenus.tsx": 1,
  "client/pages/Room.tsx": 1,
  "client/panels/TokenPanel.tsx": 1,
};

const files = clientFiles().filter((f) => !/\.test\.tsx?$/.test(f.path));

describe("the source of the controls", () => {
  test("no control made with a kind passes a look of its own", () => {
    assert.deepEqual(files.flatMap(styled), []);
  });

  test("a component draws at most one Main", () => {
    assert.deepEqual(files.flatMap(extraMains), []);
  });

  test("nothing new wears the eye by itself", () => {
    const found: Record<string, number> = {};
    for (const f of files) {
      const eyes = [...stripComments(f.text).matchAll(EYE)].length;
      if (eyes > 0 && f.path.endsWith(".tsx") && !f.path.startsWith("client/components/kinds/")) found[f.path] = eyes;
    }
    assert.deepEqual(found, EYES);
  });

  test("the checks see what they look for", () => {
    const file = (text: string): SourceFile => ({ path: "client/x.tsx", text: `import { Main } from "../components/kinds/index.ts";\n${text}` });
    assert.deepEqual(styled(file("const a = <Main onClick={() => (a > b ? { style: 1 } : 2)} style={{ color: red }}>Save</Main>;")), ["client/x.tsx: Main"]);
    assert.deepEqual(styled(file("const a = <Act icon=\"edit\" onClick={() => go({ style: 1 })}><i style={{}} /></Act>;")), []);
    assert.deepEqual(extraMains(file("function A() {\n  return (<><Main>Save</Main><p /><Main>Send</Main></>);\n}")), ["client/x.tsx: A"]);
    assert.deepEqual(extraMains(file("function A() {\n  if (x) return <Main>Save</Main>;\n  return <Main>Send</Main>;\n}")), [], "one or the other");
    assert.deepEqual(extraMains(file("function A() {\n  return <ActionRow main={[<Main key=\"a\">Save</Main>, <Main key=\"b\">Place</Main>]} />;\n}")), [], "two steps of one row");
    assert.deepEqual(extraMains(file("function A() {\n  return <div>{x ? (<Main>Save</Main>) : (<Main>Send</Main>)}</div>;\n}")), [], "one or the other");
    const apart = (damage: string, heal: string) => extraMains(file(`function A() {\n  return (<><Main ${damage} onClick={() => (a > b ? 1 : 2)}>Damage</Main><p /><Main ${heal}>Heal</Main></>);\n}`));
    for (const [damage, heal] of [["solid={!heal}", "solid={heal}"], ["solid={!(way || heal)}", "solid={way || heal}"], ['solid={way === "damage"}', 'solid={way === "heal"}']] as const) assert.deepEqual(apart(damage, heal), [], `${damage} and ${heal} trade the solid look`);
    for (const [damage, heal] of [["", "solid={heal}"], ["solid", "solid={heal}"], ["solid={true}", "solid={!heal}"], ["solid={heal}", "solid={heal}"], ["solid={canSave}", "solid={canPlace}"], ["solid={!way || heal}", "solid={way || heal}"], ['solid={way === "heal"}', 'solid={other === "damage"}'], ['solid={way === "heal"}', 'solid={way === "heal"}']] as const) assert.deepEqual(apart(damage, heal), ["client/x.tsx: A"], `${damage} and ${heal}`);
    assert.equal([...'<Icon name="hidden" /> <Button icon={on ? "hidden" : "shown"} />'.matchAll(EYE)].length, 2);
  });
});
