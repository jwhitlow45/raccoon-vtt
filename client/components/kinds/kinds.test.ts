import "../testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { CHECK, CHECK_ROOM } from "../../lib/kindLooks.ts";
import { KIND_COLORS, LOOKS } from "./look.ts";
import type { LossSign, RemoveSign } from "./signs.ts";

const { createElement: h } = await import("react");
const { renderToStaticMarkup: html } = await import("react-dom/server");
const { Act, ActFile, ActionRow, Add, ChooseFolded, ChooseLong, ChooseOne, FillIn, Go, GoLink, GoRow, Leave, Main, Open, OpenLine, Part, PickAny, Pill, Remove, RemoveStep, Step, SwitchView, TurnOn, TurnOnInBar, TurnOnMark, Type, TypeAlone, TypeLong } = await import("./index.ts");
const { Press } = await import("./Press.tsx");
const { OptAct } = await import("../../features/measure/optionKinds.tsx");
const { StandContext } = await import("./stand.ts");
const { Held } = await import("../Held.tsx");
const { Icon } = await import("../Icon.tsx");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");

/*
 * What each kind says to a screen reader and keeps from a caller, in its
 * markup. Sizes and the ring need a browser: e2e/kinds.e2e.ts. So do the
 * keys: e2e/kinds-taps.e2e.ts.
 */

const go = () => {};

/** What a reader hears of some markup: its words without what is hidden from it, and without tags. */
function heard(markup: string): string {
  let out = markup;
  // One hidden element at a time, from its tag to the close that matches it.
  for (;;) {
    const at = out.search(/<(\w+)[^>]*aria-hidden="true"/);
    if (at < 0) return out.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    const tag = /^<(\w+)/.exec(out.slice(at))![1]!;
    let depth = 0;
    let end = at;
    for (const m of out.slice(at).matchAll(new RegExp(`<(/?)${tag}\\b[^>]*?(/?)>`, "g"))) {
      depth += m[1] ? -1 : m[2] ? 0 : 1;
      end = at + m.index + m[0].length;
      if (depth === 0) break;
    }
    out = out.slice(0, at) + out.slice(end);
  }
}

const tagOf = (markup: string) => /<(?:button|a|input)[^>]*>/.exec(markup)![0];

describe("a section", () => {
  test("that the room's search finds takes its anchor on the title, which takes focus from script and stays out of the tab order", () => {
    const found = html(h(Part, { title: "Player password", search: "menu.members.password", children: "Words" }));
    assert.match(found, /<h3 [^>]*data-search="menu\.members\.password"[^>]*tabindex="-1"[^>]*>Player password<\/h3>/);
    assert.equal(found.split("data-search").length, 2, "on the title alone");
    const plain = html(h(Part, { title: "Player password", children: "Words" }));
    assert.ok(!plain.includes("data-search") && !plain.includes("tabindex"), "a title no search goes to takes no focus");
  });
});

describe("a line of ⋯, which has no box", () => {
  test("wears a sign before its words, so it reads as no setting and no text", () => {
    const sign = (markup: string) => markup.indexOf("<svg") >= 0 && markup.indexOf("<svg") < markup.search(/data-words=""/);
    assert.ok(sign(html(h(Act, { line: true, icon: "undo", children: "Undo" }))));
    assert.ok(sign(html(h(Act, { line: true, players: "hide", children: "Fog all" }))));
    assert.ok(sign(html(h(Leave, { line: true, children: "Cancel" }))));
    assert.ok(sign(html(h(Remove, { line: true, asks: "undo", onRemove: go, children: "Clear" }))));
    // @ts-expect-error: an act's line has no look of its own without one.
    void h(Act, { line: true, children: "Undo" });
    // Among nothing but such lines the words alone say it.
    assert.ok(!html(h(Act, { line: "list", children: "Fireball" })).includes("<svg"));
  });

  test("is asked of every act a tool's options hold, since each may wait there", () => {
    // @ts-expect-error: no icon and no lineIcon.
    void h(OptAct, { children: "Bring to front" });
    assert.ok(!html(h(OptAct, { lineIcon: "arrowUp", children: "Bring to front" })).includes("<svg"), "in the row its box says as much");
  });
});

describe("a control that can be busy", () => {
  test("keeps its words and stays in reach of the keyboard, and has a place beside it for what is said once the work has lasted a moment", () => {
    const rest = html(h(Main, { busy: false, busyWords: "Saving", children: "Save" }));
    const busy = html(h(Main, { busy: true, busyWords: "Saving", children: "Save" }));
    const parts = (markup: string) => [heard(markup.slice(0, markup.indexOf("</button>"))), heard(markup.slice(markup.indexOf("</button>") + 9))];
    assert.deepEqual(parts(rest), ["Save", ""]);
    assert.deepEqual(parts(busy), ["Save", ""], "a quick save says nothing");
    for (const markup of [rest, busy]) {
      assert.match(markup, /<\/button><span role="status" style="position:absolute/, "the place of what is said is there from the start, and unseen");
      assert.ok(!/\sdisabled(=|\s|>)/.test(tagOf(markup)), "never disabled, or it would lose the focus");
    }
    assert.ok(!html(h(Main, { children: "Save" })).includes('role="status"'));
    assert.ok(tagOf(busy).includes('aria-busy="true"') && !tagOf(rest).includes("aria-busy"));
    assert.ok(!tagOf(busy).includes("data-taps"), "a mouse changes nothing on it");
  });

  test("a TurnOn and a GoRow have a place for what is said too, beside the control and never in its name", () => {
    for (const [what, node] of [
      ["TurnOn", (own: object) => h(TurnOn, { on: true, onChange: go, children: "Turn sound", ...own })],
      ["GoRow", (own: object) => h(GoRow, { onClick: go, children: "Mara", ...own })],
      ["GoRow with a bin", (own: object) => h(GoRow, { onClick: go, children: "Mara", beside: h(Remove, { alone: true, asks: "undo", onRemove: go, children: "Delete Mara" }), ...own })],
    ] as const) {
      const places = (markup: string) => [...markup.matchAll(/<\/button><span role="status"[^>]*><\/span>/g)].length;
      const without = places(html(node({})));
      for (const busy of [false, true]) assert.equal(places(html(node({ busy, busyWords: "Waiting" }))), without + 1, `${what}, busy ${busy}`);
      assert.ok(tagOf(html(node({ busy: true, busyWords: "Waiting" }))).includes('aria-busy="true"'), what);
    }
  });

  test("keeps the look of being chosen, and only takes no tap", () => {
    for (const [what, node] of [
      ["GoRow", (own: object) => h(GoRow, { here: true, onClick: go, children: "Mara", ...own })],
      ["TurnOn", (own: object) => h(TurnOn, { on: true, onChange: go, children: "Turn sound", ...own })],
      ["TurnOnInBar", (own: object) => h(TurnOnInBar, { on: true, icons: { on: "volume", off: "muted" }, onChange: go, children: "Sound", ...own })],
    ] as const) {
      const [rest, busy] = [false, true].map((busy) => tagOf(html(node({ busy, busyWords: "Waiting" })))) as [string, string];
      const look = (tag: string) => ["background-color", "border-color", "color", "box-shadow"].map((name) => new RegExp(`[";]${name}:([^;"]*)`).exec(tag)?.[1]);
      assert.deepEqual(look(busy), look(rest), what);
      assert.ok(busy.includes("data-chosen") && busy.includes("cursor:default") && rest.includes("cursor:pointer"), what);
    }
  });

  test("keeps the room of every face it is given, each with a spinner's room if it may be busy, and says only what stands", () => {
    const faces = [{ words: "Save" }, { words: "Saved" }, { words: "Place on the map", players: "show" }] as const;
    // What is laid out, each as its signs and its words, whichever of them shows.
    const laid = (markup: string) => [...new Set([...markup.matchAll(/((?:<svg[\s\S]*?<\/svg>)?)<span data-words=""[^>]*>([^<]*)</g)].map((m) => `${m[1] ? "sign " : ""}${m[2]}`))].sort();
    for (const kind of [Main, Act]) {
      const markup = html(h(kind, { faces, children: "Save" }));
      assert.deepEqual(laid(markup), ["Save", "Saved", "sign Place on the map"]);
      assert.equal(heard(markup), "Save");
      const all = ["Save", "Saved", "sign Place on the map", "sign Save", "sign Saved"];
      for (const busy of [false, true]) for (const children of ["Save", "Saved"]) assert.deepEqual(laid(html(h(kind, { faces, busy, busyWords: "Saving", children }))), all, "the same room in every state");
    }
  });

  test("without a box begins where its line does, also with fewer words than the most it holds room for", () => {
    const faces = [{ icon: "copy", words: "Copy player link" }, { icon: "copy", words: "Copied" }] as const;
    assert.match(html(h(Act, { quiet: true, icon: "copy", faces, children: "Copied" })), /display:inline-grid;justify-items:start/);
    assert.match(html(h(Act, { icon: "copy", faces, children: "Copied" })), /display:inline-grid;justify-items:center/, "in a box they stand in its middle");
  });

  test("off with a reason keeps its place in the Tab order and is described by the reason, in the look of off", () => {
    for (const node of [h(Main, { why: "Type a name first.", children: "Save" }), h(Act, { why: "Type a name first.", icon: "edit", alone: "bare", children: "Save" })]) {
      const markup = html(node);
      const tag = tagOf(markup);
      assert.ok(!/\sdisabled(=|\s|>)/.test(tag) && tag.includes('aria-disabled="true"') && !tag.includes("data-taps"), tag);
      assert.ok(tag.includes(`color:${KIND_COLORS.off.words}`), tag);
      const id = /aria-describedby="([^"]+)"/.exec(tag)![1]!;
      assert.ok(new RegExp(`<span id="${id}" hidden="">Type a name first\\.</span>`).test(markup), markup);
    }
    assert.ok(tagOf(html(h(Act, { href: "/export", why: "Nothing to pack.", children: "Download" }))).startsWith("<a "), "a link stays one, or it would lose the focus as it turns off");
    assert.ok(/\sdisabled=""/.test(tagOf(html(h(Main, { disabled: true, why: "Type a name first.", children: "Save" })))), "a hard off stays one");
  });

  test("says as a link that it is off while busy, and is still one the keyboard reaches", () => {
    const link = (busy: boolean) => tagOf(html(h(Act, { href: "/export", busy, busyWords: "Packing", children: "Download" })));
    for (const busy of [false, true]) assert.ok(link(busy).startsWith("<a ") && link(busy).includes('href="/export"'));
    assert.ok(link(true).includes('aria-disabled="true"') && link(true).includes('aria-busy="true"') && !link(false).includes("aria-disabled"));
  });
});

describe("Leave", () => {
  test("that folds away what is over it has the arrow up before its words, and is named by the words", () => {
    const markup = html(h(Leave, { folds: true, children: "Hide the player link" }));
    assert.equal(heard(markup), "Hide the player link");
    const arrow = /<svg.*?<\/svg>/.exec(html(h(Icon, { name: "chevronUp", size: "sm" })))![0].match(/ d="[^"]*"/)![0];
    assert.ok(markup.includes(arrow) && markup.indexOf(arrow) < markup.indexOf("Hide the player link"));
    assert.ok(!html(h(Leave, { children: "Cancel" })).includes("<svg"), "one that only backs out has words alone");
  });
});

describe("Remove", () => {
  test("keeps the room of its question from the start, and says only its own words", () => {
    const markup = html(h(Remove, { about: "link", onRemove: go, children: "Revoke" }));
    assert.ok(markup.includes("Revoke?"), "the question's copy");
    assert.equal(heard(markup), "Revoke");
    assert.ok(markup.includes('role="status"'), "the announcement's place is there before it is needed");
  });

  test("wears the sign of what it takes away", () => {
    const drawn = (sign?: RemoveSign) => /<svg.*?<\/svg>/.exec(html(h(Remove, { sign, asks: "undo", onRemove: go, children: "End" })))![0];
    const signs = [undefined, "door", "key", "link", "flag", "dead"] as const;
    assert.equal(new Set(signs.map(drawn)).size, signs.length);
    assert.equal(drawn(), drawn("bin"));
  });

  test("the red answer to a question that deletes nothing wears a sign of its own", () => {
    const drawn = (sign?: LossSign) => /<svg.*?<\/svg>/.exec(html(h(RemoveStep, { about: "level", lost: "Lower Bree to level 3?", sign, onLeave: go, onRemove: go, children: "Lower to level 3 and save" })))![0];
    const signs = [undefined, "door", "key", "link", "flag", "dead", "seen", "unseen", "lower", "earlier", "over", "starts"] as const;
    assert.equal(new Set(signs.map(drawn)).size, signs.length);
    assert.equal(drawn(), drawn("bin"));
  });

  test("the red answer wears the armed look, at work too, so it is not taken for the button that opened the question", () => {
    const answer = (busy: boolean) => /<button[^>]*data-kind="remove"[^>]*>/.exec(html(h(RemoveStep, { about: "scene", lost: "Gone for good.", busy, busyWords: "Deleting", onLeave: go, onRemove: go, children: "Delete scene" })))![0];
    const { backgroundColor, borderColor } = LOOKS.remove.armed;
    for (const tag of [answer(false), answer(true)]) assert.ok(tag.includes(`background-color:${backgroundColor};border-color:${borderColor}`), tag);
    assert.ok(!tagOf(html(h(Remove, { asks: "step", onRemove: go, children: "Delete scene" }))).includes(`background-color:${backgroundColor}`), "the one that opens it rests");
  });

  test("that asks in a step ends in dots and keeps no question", () => {
    const markup = html(h(Remove, { asks: "step", onRemove: go, children: "Delete the scene" }));
    assert.equal(heard(markup), "Delete the scene\u2026");
    assert.ok(!markup.includes("scene?") && !markup.includes('role="status"'));
  });

  test("alone is named by its words, and a step is a group named by what is lost", () => {
    assert.ok(tagOf(html(h(Remove, { about: "goblin", alone: true, onRemove: go, children: "Delete Goblin" }))).includes('aria-label="Delete Goblin"'));
    const step = html(h(RemoveStep, { about: "scene", lost: "The scene is gone for good.", onLeave: go, onRemove: go, children: "Delete the scene" }));
    const id = /aria-labelledby="([^"]+)"/.exec(step)![1]!;
    assert.ok(step.includes(`id="${id}"`));
    assert.equal(heard(step), "The scene is gone for good. Cancel Delete the scene");
  });
});

describe("what opens in a new tab", () => {
  test("says so in its name, seen or given, and wears the arrow out of a box", () => {
    const row = html(h(GoRow, { out: true, onClick: go, children: "DM guide" }));
    assert.equal(heard(row), "DM guide (opens in a new tab)");
    assert.notEqual(row, html(h(GoRow, { onClick: go, children: "DM guide" })));
    assert.ok(tagOf(html(h(GoRow, { out: true, label: "The guide", onClick: go, children: "DM guide" }))).includes('aria-label="The guide (opens in a new tab)"'));
    assert.equal(heard(html(h(Go, { out: true, href: "/guide", children: "Rules" }))), "Rules (opens in a new tab)");
    assert.equal(heard(html(h(GoLink, { out: true, href: "/guide", children: "Fights" }))), "Fights (opens in a new tab)");
    assert.equal(heard(html(h(Go, { href: "/guide", children: "Rules" }))), "Rules");
  });

  test("the row of the part that is open has a tab's line under it, says so, and nothing around it changes", () => {
    const tag = (own: object) => tagOf(html(h(GoRow, { index: true, onClick: go, children: "Dice", ...own })));
    const edge = (t: string) => t.match(/(?:background-color|border-color|[^-]color):[^;"]+/g);
    const shown = tag({ shown: true, data: { "data-rvtt-action": "dice" } });
    assert.ok(shown.includes(`box-shadow:${LOOKS.view.chosen.boxShadow}`) && shown.includes('aria-current="true"') && shown.includes('data-chosen=""'));
    assert.ok(shown.includes('data-rvtt-action="dice"'), "what other parts of the app find it by is on the button");
    assert.deepEqual(edge(shown), edge(tag({})), "the box and the words keep their colors");
    assert.ok(!/box-shadow|aria-current/.test(tag({ shown: false })));
  });

  test("a row names the key that does the same, and one without says none", () => {
    const tag = tagOf(html(h(GoRow, { keys: { title: "View (I)", aria: "I" }, onClick: go, children: "View" })));
    assert.ok(tag.includes('aria-keyshortcuts="I"') && tag.includes('title="View (I)"'));
    assert.ok(!/aria-keyshortcuts|title=/.test(tagOf(html(h(GoRow, { onClick: go, children: "View" })))));
  });
});

describe("what a control says of its state", () => {
  test("Open and OpenLine say whether they are open, and keep a shut part's value to that", () => {
    assert.ok(tagOf(html(h(Open, { open: true, menu: "menu", controls: "m", children: "More" }))).includes('aria-expanded="true"'));
    const shut = html(h(Open, { open: false, menu: "menu", controls: "m", children: "More" }));
    assert.ok(tagOf(shut).includes('aria-haspopup="menu"') && !tagOf(shut).includes("aria-controls"), "nothing to control while it is not drawn");
    assert.equal(heard(html(h(OpenLine, { open: false, onClick: go, value: "Pass or fail shown", children: "Players see" }))), "Players see Pass or fail shown");
    assert.equal(heard(html(h(OpenLine, { open: true, onClick: go, value: "Pass or fail shown", children: "Players see" }))), "Players see");
  });

  test("a shut part's value wraps, and one that only repeats what is in the part is cut on its one line, still whole for a screen reader", () => {
    const line = (cut?: boolean) => html(h(OpenLine, { open: false, onClick: go, value: "Thorn 20 Longsword and 2 more", cut, children: "Recent rolls" }));
    assert.ok(!line().includes("text-overflow"));
    assert.ok(/text-overflow:ellipsis;white-space:nowrap[^>]*>Thorn 20 Longsword and 2 more</.test(line(true)), line(true));
    assert.equal(heard(line(true)), heard(line()));
  });

  test("Open keeps what a popover's anchorProps say of it", () => {
    const anchorProps = (open: boolean) => ({ ref: go, "aria-haspopup": "menu", "aria-expanded": open, "aria-controls": open ? "m" : undefined, onClick: go, onKeyDown: go }) as const;
    for (const sign of [undefined, "dots"] as const) {
      const opened = tagOf(html(h(Open, { ...anchorProps(true), open: true, sign, children: "More" })));
      for (const has of ['aria-haspopup="menu"', 'aria-expanded="true"', 'aria-controls="m"']) assert.ok(opened.includes(has), `${has} on ${opened}`);
      const shut = tagOf(html(h(Open, { ...anchorProps(false), open: false, sign, children: "More" })));
      assert.ok(shut.includes('aria-haspopup="menu"') && shut.includes('aria-expanded="false"') && !shut.includes("aria-controls"));
    }
  });

  test("an Open whose icon stands alone has its words as its name, says that it is open, and draws no arrow", () => {
    for (const open of [false, true]) {
      const markup = html(h(Open, { open, menu: "dialog", icon: "conditions", alone: "bare", onClick: go, children: "Conditions" }));
      const tag = tagOf(markup);
      for (const has of ['aria-label="Conditions"', 'aria-haspopup="dialog"', `aria-expanded="${open}"`]) assert.ok(tag.includes(has), `${has} on ${tag}`);
      assert.ok(markup.includes(html(h(Icon, { name: "conditions", size: "md" }))) && markup.match(/<svg/g)?.length === 1, "its own icon and nothing beside it");
    }
  });

  test("an icon alone shows its words on hover and focus, and never in a native title, which a keyboard does not show (docs/design/design-v1-icons.md 3)", () => {
    for (const alone of ["bare", "boxed"] as const) {
      const repeats = html(h(Act, { icon: "undo", alone, onClick: go, children: "Undo" }));
      assert.ok(tagOf(repeats).includes('aria-label="Undo"') && !/ title=/.test(repeats), tagOf(repeats));
      assert.match(repeats, /<div[^>]*role="tooltip"[^>]*>Undo<\/div>/);
      assert.doesNotMatch(repeats, /aria-describedby/, "a tip that only repeats the name is not read twice");
      const more = html(h(Act, { icon: "undo", alone, title: "Undo your last change", "aria-describedby": "own-note", onClick: go, children: "Undo" }));
      assert.match(more, /aria-describedby="own-note [^"]+"[\s\S]*role="tooltip"[^>]*>Undo your last change</, "one that says more is a description, beside the caller's own");
    }
    const worded = html(h(Act, { icon: "copy", title: "Copies the link", onClick: go, children: "Copy" }));
    assert.match(tagOf(worded), / title="Copies the link"/, "words beside an icon keep the native title");
    assert.doesNotMatch(worded, /role="tooltip"/);
  });

  test("open, the sign alone has a box over what covers the page and none over a part of its own row", () => {
    const opened = (menu?: "menu" | "dialog") => tagOf(html(h(Open, { open: true, sign: "dots", menu, onClick: go, children: "Goblin options" })));
    for (const menu of ["menu", "dialog"] as const) assert.ok(opened(menu).includes("data-chosen"), menu);
    assert.ok(opened().includes('aria-expanded="true"') && !opened().includes("data-chosen"));
    assert.ok(opened().includes("data-taps"), "a mouse finds it as while shut");
  });

  test("Go says where you are, and a row says why it is off and keeps its place in the Tab order", () => {
    assert.ok(tagOf(html(h(Go, { here: true, children: "Stat block" }))).includes('aria-current="page"'));
    const row = html(h(GoRow, { onClick: go, why: "Not on this scene", detail: "12 of 17 HP", children: "Mara" }));
    assert.equal(heard(row), "Mara", "its reason is no part of its name");
    assert.ok(tagOf(row).includes('aria-disabled="true"') && !/\sdisabled(=|\s|>)/.test(tagOf(row)));
  });

  test("a row's reason for being off is its description, whether its words or a label name it", () => {
    for (const label of [undefined, "Continue as Mara"]) {
      const row = html(h(GoRow, { onClick: go, why: "In use on another device", label, children: "Mara" }));
      const id = /aria-describedby="([^"]+)"/.exec(tagOf(row))![1]!;
      assert.ok(row.includes(`<span id="${id}"`) && /In use on another device/.test(row.slice(row.indexOf(`id="${id}"`))));
      if (label) assert.ok(tagOf(row).includes(`aria-label="${label}"`));
    }
    assert.ok(!tagOf(html(h(GoRow, { onClick: go, detail: "12 of 17 HP", children: "Mara" }))).includes("aria-describedby"));
  });

  test("one Tab stop for a SwitchView, and one name for a TurnOn whether it is on or off", () => {
    const views = html(h(SwitchView, { label: "Panels", value: "b", onChange: go, views: [{ value: "a", label: "Party" }, { value: "b", label: "Log" }] }));
    assert.deepEqual([...views.matchAll(/tabindex="(-?\d)"/g)].map((m) => m[1]), ["-1", "0"]);
    assert.deepEqual([...views.matchAll(/aria-selected="(\w+)"/g)].map((m) => m[1]), ["false", "true"]);
    for (const on of [false, true]) {
      const markup = html(h(TurnOn, { on, onChange: go, children: "Turn sound" }));
      assert.equal(heard(markup), "Turn sound");
      assert.ok(tagOf(markup).includes('role="switch"') && tagOf(markup).includes(`aria-checked="${on}"`));
    }
    assert.ok(tagOf(html(h(TurnOnMark, { icon: "notes", on: true, onChange: go, children: "Note" }))).includes('aria-label="Note"'));
  });

  test("a TurnOnInBar with two icons shows the one of its state and no switch, and without them a switch and no box", () => {
    const icons = { on: "hidden", off: "shown" } as const;
    const eye = (name: "hidden" | "shown") => html(h(Icon, { name, size: "sm" }));
    for (const on of [false, true]) {
      const boxed = html(h(TurnOnInBar, { icons, on, onChange: go, children: "Secret" }));
      assert.ok(boxed.includes(eye(icons[on ? "on" : "off"])) && !boxed.includes(eye(icons[on ? "off" : "on"])), `on: ${on}`);
      assert.ok(boxed.includes('data-kind="turnOnBar"') && !boxed.includes("data-knob"));
      const words = html(h(TurnOnInBar, { on, onChange: go, children: "Snap" }));
      assert.ok(words.includes('data-kind="turnOnWords"') && words.includes("data-knob"));
      for (const markup of [boxed, words]) assert.ok(tagOf(markup).includes('role="switch"') && tagOf(markup).includes(`aria-checked="${on}"`));
      assert.equal(heard(boxed), "Secret", "its name never changes");
    }
  });

  test("a TurnOnInBar for one deed is a box that is pressed, and no switch", () => {
    for (const on of [false, true]) {
      const once = html(h(TurnOnInBar, { once: true, on, onChange: go, children: "Place freely once" }));
      assert.ok(tagOf(once).includes(`aria-pressed="${on}"`) && !tagOf(once).includes("role="), tagOf(once));
      assert.ok(once.includes('data-kind="turnOnBar"') && !once.includes("data-knob") && !once.includes("<svg"), once);
    }
  });

  test("a quiet Act and a quiet Remove have no box, and a sign before their words", () => {
    for (const [kind, control] of [["actQuiet", h(Act, { quiet: true, icon: "copy", children: "Copy" })], ["removeQuiet", h(Remove, { quiet: true, sign: "dead", asks: "undo", children: "Mark dead", onRemove: go })]] as const) {
      const markup = html(control);
      assert.ok(tagOf(markup).includes(`data-kind="${kind}"`) && tagOf(markup).includes("data-flat") && tagOf(markup).includes("data-hang"), tagOf(markup));
      assert.ok(markup.indexOf("<svg") > 0 && markup.indexOf("<svg") < markup.indexOf("data-words"), kind);
    }
  });

  test("a view switch starts on the edge of what is under it, with a gray line under all of its views", () => {
    const markup = html(h(SwitchView, { label: "Images", value: "icons", onChange: go, views: [{ value: "icons", label: "Icons" }, { value: "link", label: "Link" }] }));
    assert.match(/^<div[^>]*>/.exec(markup)![0], /role="tablist"[^>]*box-shadow:inset 0 -1px 0 /);
    assert.equal(markup.match(/<button/g)?.length, 2);
    const views = [...markup.matchAll(/<button[^>]*>/g)].map(([view]) => view);
    for (const view of views) assert.match(view, /min-width:44px;.*padding-inline:0;.*;border-inline-width:0[;"]/, "a short name keeps 44 px to tap");
    assert.deepEqual(views.map((view) => /justify-content:([^;"]+)/.exec(view)?.[1]), ["flex-start", "center"]);
  });

  test("more than four views wrap by halves, so none stands alone on a second line, and stand closer where the line is narrow", () => {
    const of = (n: number) => html(h(SwitchView, { label: "Images", value: "v0", onChange: go, views: Array.from({ length: n }, (_, i) => ({ value: `v${i}`, label: `View ${i}` })) }));
    const halves = (markup: string) => markup.split('role="presentation"').slice(1).map((part) => part.match(/<button/g)?.length);
    assert.deepEqual([4, 5, 6].map((n) => halves(of(n))), [[], [3, 2], [3, 3]]);
    const places = (n: number) => [...of(n).matchAll(/<button[^>]*justify-content:([^;"]+)/g)].map((m) => m[1]);
    assert.deepEqual([places(4), places(5)], [["flex-start", "center", "center", "center"], ["flex-start", ...Array(4).fill("var(--rvtt-view-place, center)")]]);
    for (const [n, narrow] of [[4, false], [5, true]] as const) assert.deepEqual([of(n).includes("var(--rvtt-view-gap, 24px)"), of(n).includes("container-name:rvtt-views")], [narrow, narrow]);
  });

  test("a view with a short name is heard by its whole name, and only a switch with one measures its own width", () => {
    const of = (short?: string) => html(h(SwitchView, { label: "Images", value: "web", onChange: go, views: [{ value: "web", label: "Search the web", ...(short ? { short } : null) }, { value: "link", label: "Link" }] }));
    const [web] = [...of("Web").matchAll(/<button[^>]*>.*?<\/button>/g)].map((m) => m[0]);
    assert.ok(web!.includes('aria-label="Search the web"') && web!.includes('class="rvtt-label-long">Search the web<') && web!.includes('class="rvtt-label-short">Web<'), web);
    assert.ok(of("Web").includes("container-name:rvtt-views") && !of().includes("container-name") && !of().includes('aria-label="Search the web"'));
  });

  test("a pill's check or cross takes the room its sides give up, and leaves both ends alike by what is painted", () => {
    const sides = (props: { picked?: boolean; out?: boolean }) => {
      const [start, end = start] = /padding-inline:([^;"]+)/.exec(tagOf(html(h(Pill, { ...props, children: "Mara" }))))![1]!.split(" ").map((v) => Number.parseFloat(v));
      return { start: start!, end: end! };
    };
    const rest = sides({ picked: false });
    for (const [props, air] of [[{ picked: true }, { start: 4, end: 0 }], [{ out: true }, { start: 0, end: 5 }]] as const) {
      const on = sides(props);
      assert.equal(on.start + on.end + CHECK.size + CHECK.gap, rest.start + rest.end, "as wide as at rest");
      assert.deepEqual([on.start * 64, on.end * 64].map((v) => v % 1), [0, 0], "each side is whole 1/64 px, since the browser cuts off the rest");
      // The check leaves 4 of its 24 units empty before its paint, and the cross 5 after.
      const paint = { start: on.start + (air.start * CHECK.size) / 24, end: on.end + (air.end * CHECK.size) / 24 };
      assert.ok(Math.abs(paint.start - paint.end) <= 1 / 64, JSON.stringify(paint));
    }
  });

  test("a choice may draw its words with marks on them, and is named by the plain words", () => {
    const drawn = h("mark", {}, "Wisdom");
    const marked = html(h(ChooseOne<string>, { label: "Which one", value: "a", choices: [{ value: "a", label: "Wisdom", drawn, title: "Wisdom, proficient" }, { value: "b", label: "Dexterity" }], onChange: go }));
    assert.match(marked, /<span data-words=""[^>]*><mark>Wisdom<\/mark><\/span>/);
    assert.match(marked, /aria-label="Wisdom, proficient"/);
    assert.match(marked, />Dexterity<\/span>/);
  });

  test("ChooseOne may hold nothing, as one shape with no frame", () => {
    const choices = [{ value: "a", label: "Dark" }, { value: "b", label: "Light" }];
    const three = html(h(ChooseOne<string>, { label: "Theme", value: null, choices: [...choices, { value: "c", label: "Auto" }], onChange: go, onClear: go }));
    assert.ok(!three.includes("data-kind-frame"));
    assert.deepEqual([...three.matchAll(/border-radius:([^;"]*)/g)].map((m) => m[1]), ["10px 0px 0px 10px", "0px 0px 0px 0px", "0px 10px 10px 0px"], "round only at the shape's ends");
    assert.equal(three.match(/data-divider/g)?.length, 2, "a line between each two");
    const group = (markup: string) => /role="radiogroup"[^>]*>/.exec(markup)![0];
    assert.match(group(three), /flex-wrap:wrap;row-gap:4px/, "three go on in a second line before a word breaks");
    assert.match(group(html(h(ChooseOne<string>, { label: "Theme", value: null, choices, onChange: go, onClear: go }))), /flex-wrap:nowrap/, "two stay on one line");
    assert.ok(!html(h(ChooseOne<string>, { label: "Theme", value: "a", choices, onChange: go })).includes("data-divider"));
    assert.ok(html(h(ChooseOne<string>, { label: "Theme", value: "a", choices, onChange: go })).includes("data-kind-frame"));
    assert.ok(!html(h(ChooseOne<string>, { label: "Theme", value: null, choices, onChange: go, onClear: go })).includes("checked"));
    assert.equal(html(h(ChooseOne<string>, { label: "Theme", value: "b", choices, onChange: go })).match(/checked/g)?.length, 1);
  });

  test("a pill says whether it is in, and one that only goes out is no toggle and shows a cross", () => {
    const pill = (props: object) => html(h(Pill, { onClick: go, children: "Goblin", ...props }));
    for (const picked of [false, true]) assert.ok(tagOf(pill({ picked })).includes(`aria-pressed="${picked}"`), `picked: ${picked}`);
    const out = pill({ out: true, "data-filter": "goblin" });
    assert.ok(tagOf(out).includes('aria-label="Take out Goblin"') && tagOf(out).includes('data-filter="goblin"') && !tagOf(out).includes("aria-pressed"), tagOf(out));
    assert.ok(out.includes(html(h(Icon, { name: "close", size: CHECK.size }))), "the cross");
  });

  test("a pill that is off with a reason keeps the focus and shows whether it is in", () => {
    for (const picked of [false, true]) {
      const markup = html(h(Pill, { picked, why: "Eight at most.", onClick: go, children: "Goblin" }));
      const tag = tagOf(markup);
      assert.ok(!/\sdisabled(=|\s|>)/.test(tag) && tag.includes('aria-disabled="true"') && !tag.includes("data-taps") && tag.includes(`color:${KIND_COLORS.off.words}`), tag);
      assert.equal(tag.includes('aria-pressed="true"'), picked);
      const id = /aria-describedby="([^"]+)"/.exec(tag)![1]!;
      assert.ok(markup.includes(`<span id="${id}" hidden="">Eight at most.</span>`), markup);
    }
  });

  test("a pick that hurts or heals wears its own color, in the frame and in the one box that stands for it", () => {
    const { effects } = KIND_COLORS;
    const choices = [{ value: "hurt", label: "Damage", sign: "-", effect: "harm" as const }, { value: "heal", label: "Heal", sign: "+", effect: "heal" as const }, { value: "set", label: "Set", title: "Set HP", sign: "=" }];
    const edge = (tag: string) => /border-color:([^;"]+)/.exec(tag)![1];
    const box = (value: string | null, short = false) => html(h(RoomScopeProvider, { scope: new RoomScope(), children: h(ChooseFolded<string>, { label: "Way", value, choices, onChange: go, short }) }));
    for (const [value, color] of [["hurt", effects.harm.edge], ["heal", effects.heal.edge], ["set", KIND_COLORS.accent.fill]] as const) {
      const frame = html(h(ChooseOne<string>, { label: "Way", value, choices, onChange: go }));
      const picked = [...frame.matchAll(/<label[^>]*>/g)].map(([tag]) => tag).filter((tag) => tag.includes("data-chosen"));
      assert.deepEqual(picked.map(edge), [color], value);
      const off = html(h(ChooseOne<string>, { label: "Way", value, choices, disabled: true, onChange: go }));
      assert.ok(!off.includes(effects.harm.edge) && !off.includes(effects.heal.edge) && off.includes(KIND_COLORS.off.words), `${value}: off, in the look of off`);
      assert.equal(edge(/<button[^>]*>/.exec(box(value))![0]), color, value);
    }
    assert.deepEqual([heard(box("heal")), heard(box("heal", true))], ["Heal", "+"], "its sign alone where the word has no room");
    assert.match(box("heal", true), /aria-label="Way: Heal"/);
    assert.match(box("set"), /aria-label="Way: Set HP"/);
    assert.match(box("heal"), /aria-haspopup="menu"/);
    assert.ok(!box(null).includes("data-chosen"), "nothing picked, nothing lit");
    assert.deepEqual([heard(box(null)), heard(box(null, true))], ["Choose", "?"], "and no choice's word stands for one");
  });

  test("choices that fill their row stand in one line, else in even shorter ones, else each alone, and never two over one", () => {
    // The browser's own arithmetic, with a zero 9 px wide.
    const px = (css: string, width: number): number => {
      const words = css.match(/max|min|[\d.]+|px|ch|%|[()+*,-]/g)!;
      const one = (): number => {
        const word = words.shift()!;
        if (word === "max" || word === "min") return Math[word](...list());
        if (word === "(") return [sum(), words.shift()][0] as number;
        const unit = { px: 1, ch: 9, "%": width / 100 }[words[0]!];
        if (unit !== undefined) words.shift();
        return Number(word) * (unit ?? 1);
      };
      const list = (): number[] => {
        const all: number[] = [];
        do {
          words.shift();
          all.push(sum());
        } while (words[0] === ",");
        words.shift();
        return all;
      };
      const product = (): number => {
        let now = one();
        while (words[0] === "*") now *= [words.shift(), one()][1] as number;
        return now;
      };
      const sum = (): number => {
        let now = product();
        while (words[0] === "+" || words[0] === "-") now += (words.shift() === "+" ? 1 : -1) * product();
        return now;
      };
      return sum();
    };
    const linesOf = (labels: readonly string[]) => (width: number) => {
      const markup = html(h(ChooseOne<string>, { label: "Kind", value: labels[0]!, fill: true, choices: labels.map((l) => ({ value: l, label: l })), onChange: go }));
      const sizes = markup.split("<label").slice(1).map((label) => [/flex:1 1 ([^;"]*)/.exec(label)![1]!, /max-width:(max\([^;"]*)/.exec(label)![1]!] as const);
      assert.equal(sizes.length, labels.length);
      const counts = [0];
      let left = width;
      for (const [basis, most] of sizes) {
        const own = Math.min(px(basis, width), px(most, width));
        if (own > left + 0.01) {
          counts.push(0);
          left = width;
        }
        counts[counts.length - 1]! += 1;
        left -= own;
      }
      return counts;
    };
    const alone = (n: number) => Array<number>(n).fill(1);
    assert.deepEqual([700, 520, 350, 240, 130].map(linesOf(["Battle mat", "Map image", "Builder", "Dungeon", "VTT file"])), [[5], [5], [3, 2], [2, 2, 1], alone(5)]);
    assert.deepEqual([400, 200, 100].map(linesOf(["Dark", "Light"])), [[2], [2], alone(2)]);
    assert.deepEqual([400, 330, 280, 130].map(linesOf(["Squares", "Hex rows", "Hex columns"])), [[3], [3], alone(3), alone(3)]);
    assert.deepEqual([700, 280, 130].map(linesOf(["Battle mat", "Map image", "Builder", "Dungeon"])), [[4], [2, 2], alone(4)]);
    assert.deepEqual([600, 330, 200, 110, 60].map(linesOf(["Str", "Dex", "Con", "Int", "Wis", "Cha"])), [[6], [6], [3, 3], [2, 2, 2], alone(6)]);
  });

  test("the spinner of an index row with a picture turns on the picture, so the row's words keep their width", () => {
    const row = (own: object) => html(h(GoRow, { index: true, onClick: go, children: "Road", ...own }));
    const picture = h("img", { alt: "" });
    const idle = row({ leading: picture, busy: false });
    const busy = row({ leading: picture, busy: true, busyWords: "Loading" });
    const [onPicture, atEnd] = busy.split("Road") as [string, string];
    assert.ok(onPicture.length > idle.split("Road")[0]!.length + 100, "on the picture");
    assert.ok(atEnd.includes("data-row-spinner"), "and at the end for a row too narrow for its picture");
    assert.doesNotMatch(idle.split("Road")[1]!, /flex:none;width/, "no room is kept for it");
  });

  test("a choice is named by its label and what its title adds, and by the title alone where that says the label too", () => {
    const named = (label: string, title?: string) => /<input[^>]*?(?:aria-label="([^"]*)"|\/>)/.exec(html(h(ChooseOne<string>, { label: "Theme", value: "a", choices: [{ value: "a", label, title }], onChange: go })))![1];
    assert.equal(named("Live"), undefined);
    assert.equal(named("Live", "Players see each edit at once"), "Live, Players see each edit at once");
    assert.equal(named("2", "Brush, two squares"), "2, Brush, two squares");
    assert.equal(named("Stairs", "Mark stairs"), "Mark stairs");
    assert.equal(named("Adv", "Advantage"), "Adv, Advantage");
    assert.equal(named("→", "Right"), "Right");
  });

  test("a TurnOn and a Step's buttons say the key that does the same, in the title and to a screen reader", () => {
    const [locked, down, up] = [{ title: "Locked (L)", aria: "L" }, { title: "Lower (Page Down)", aria: "PageDown" }, { title: "Raise (Page Up)", aria: "PageUp" }];
    const buttons = [...(html(h(TurnOn, { on: true, keys: locked, onChange: go, children: "Locked" })) + html(h(Step, { label: "Elevation", value: 0, min: -5, max: 5, keys: { down, up }, onChange: go }))).matchAll(/<button[^>]*>/g)].map((m) => m[0]);
    assert.deepEqual(buttons.map((b) => [/title="([^"]*)"/.exec(b)?.[1], /aria-keyshortcuts="([^"]*)"/.exec(b)?.[1]]), [locked, down, up].map((k) => [k.title, k.aria]));
  });

  test("a TurnOn draws its help under its name and is described by it, and is off with a reason in the very look of off, but keeps the focus", () => {
    const fog = (more: object) => html(h(TurnOn, { on: false, onChange: go, children: "Fog", ...more }));
    const words = "Players see only what you reveal.";
    const helped = fog({ help: words });
    const id = /aria-describedby="([^"]+)"/.exec(tagOf(helped))![1]!;
    assert.ok(new RegExp(`id="${id}"[^>]*>${words.replace(".", "\\.")}<`).test(helped), helped);
    const [off, why] = [fog({ help: words, disabled: true }), fog({ why: words })];
    assert.ok(tagOf(off).includes(' disabled=""') && tagOf(why).includes('aria-disabled="true"') && !tagOf(why).includes(' disabled=""'));
    const look = (markup: string) => markup.replace(/ aria-disabled="true"| disabled=""| id="[^"]*"| aria-(?:labelledby|describedby)="[^"]*"/g, "");
    assert.equal(look(why), look(off));
  });

  test("a TurnOn at work is not disabled, says so and turns a spinner", () => {
    const markup = html(h(TurnOn, { on: true, busy: true, busyWords: "Turning it off", onChange: go, children: "Fog" }));
    assert.ok(tagOf(markup).includes('aria-busy="true"') && !tagOf(markup).includes(' disabled=""'), tagOf(markup));
    assert.match(markup, /rvtt-spin/);
  });

  test("a TurnOn's hint is its hover title and its description and is not drawn, and why it is off is described in its place", () => {
    const hint = "Spent until its next turn.";
    const reaction = (more: object) => html(h(TurnOn, { on: true, hint, onChange: go, children: "Reaction", ...more }));
    const tag = tagOf(reaction({ keys: { title: "Reaction (R)", aria: "R" } }));
    assert.ok(tag.includes(`title="${hint} Reaction (R)"`) && tag.includes(`aria-description="${hint}"`), tag);
    assert.doesNotMatch(reaction({}).replace(/<[^>]*>/g, ""), /Spent/);
    const off = reaction({ why: "Not in a fight." });
    assert.ok(tagOf(off).includes("aria-describedby=") && !tagOf(off).includes("aria-description=") && off.includes(">Not in a fight.<"), off);
  });

  test("a Step names both buttons and the value by its label, and a button at its limit keeps the focus", () => {
    const markup = html(h(Step, { label: "Elevation", value: 500, by: 5, unit: "ft", min: -500, max: 500, onChange: go }));
    assert.ok(markup.includes('aria-label="Elevation minus 5"') && markup.includes('aria-label="Elevation plus 5"'));
    const plus = /<button[^>]*plus 5[^>]*>/.exec(markup)![0];
    assert.ok(plus.includes('aria-disabled="true"') && !/\sdisabled(=|\s|>)/.test(plus));
  });

  test("a Step in words says its value and takes no typing, and its buttons say no number", () => {
    const sizes = ["Tiny", "Small", "Medium"];
    const markup = html(h(Step, { label: "Size", value: 1, min: 0, max: 2, words: (v: number) => sizes[v]!, search: "token.size", onChange: go }));
    assert.equal(heard(markup), "Small");
    assert.match(markup, /<span role="status"/, "the new value is read as it changes");
    assert.doesNotMatch(markup, /<input/);
    assert.ok(markup.includes('aria-label="Size minus"') && markup.includes('aria-label="Size plus"') && markup.includes('data-search="token.size"'));
    for (const size of sizes) assert.ok(markup.includes(size), `${size} keeps its room`);
  });

  test("a field and its label are one, and its hint or its error is read with it", () => {
    for (const markup of [html(h(Type, { label: "Difficulty", error: "Between 1 and 30." })), html(h(ChooseLong, { label: "Difficulty", error: "Between 1 and 30." }))]) {
      const id = /<label[^>]*for="([^"]+)"/.exec(markup)![1]!;
      const field = /<(?:input|select)[^>]*>/.exec(markup)![0];
      assert.ok(field.includes(`id="${id}"`));
      const words = /aria-describedby="([^"]+)"/.exec(field)![1]!;
      assert.ok(markup.includes(`id="${words}"`) && markup.includes("Between 1 and 30."));
      assert.ok(!field.includes("data-taps"), "a wrong field keeps its red edge under a mouse");
      assert.match(markup, /^<div style="display:grid;[^"]*align-content:start/, "beside a taller field, the control keeps to its label");
    }
  });
});

describe("a look of a caller's own", () => {
  test("reaches no control, not even through a spread", () => {
    // What the types refuse where it is written out.
    const own = { className: "own", style: { color: "hotpink", margin: 99 }, "data-kind": "own" };
    const drawn = (name: string, node: ReturnType<typeof h>) => {
      const markup = html(node);
      assert.ok(/ data-kind="/.test(markup), `${name} is drawn`);
      assert.ok(!/class="[^"]*\bown\b|hotpink|margin:99|data-kind="own"/.test(markup), `${name}: ${markup}`);
    };
    drawn("Act, quiet", h(Act, { ...own, quiet: true, icon: "copy", children: "Copy" }));
    drawn("Main", h(Main, { ...own, children: "Save" }));
    drawn("Act", h(Act, { ...own, children: "Duplicate" }));
    drawn("Act alone", h(Act, { ...own, icon: "edit", alone: "bare", children: "Rename" }));
    drawn("a link", h(Go, { ...own, href: "/x", children: "Rules" }));
    drawn("Remove", h(Remove, { ...own, about: "goblin", onRemove: go, children: "Delete" }));
    drawn("Leave", h(Leave, { ...own, children: "Cancel" }));
    drawn("Add", h(Add, { ...own, children: "Add a name" }));
    drawn("Open", h(Open, { ...own, open: false, children: "More" }));
    drawn("OpenLine", h(OpenLine, { ...own, open: false, onClick: go, children: "Players see" }));
    drawn("GoRow", h(GoRow, { ...own, onClick: go, children: "Mara" }));
    drawn("GoLink", h(GoLink, { ...own, children: "Fights" }));
    drawn("FillIn", h(FillIn, { ...own, children: "d20" }));
    drawn("Pill", h(Pill, { ...own, children: "Bo" }));
    drawn("Step", h(Step, { ...own, label: "How many", value: 1, min: 1, max: 8, onChange: go }));
    drawn("SwitchView", h(SwitchView, { ...own, label: "Panels", value: "a", onChange: go, views: [{ value: "a", label: "Party" }] }));
    drawn("ChooseOne", h(ChooseOne<string>, { ...own, label: "Theme", value: "a", onChange: go, choices: [{ value: "a", label: "Dark" }] }));
    drawn("TurnOn", h(TurnOn, { ...own, on: false, onChange: go, children: "Snap" }));
    drawn("TurnOnInBar", h(TurnOnInBar, { ...own, on: false, onChange: go, children: "Snap" }));
    drawn("TurnOnInBar, icons", h(TurnOnInBar, { ...own, icons: { on: "volume", off: "muted" }, on: false, onChange: go, children: "Sound" }));
    drawn("TurnOnMark", h(TurnOnMark, { ...own, icon: "notes", on: false, onChange: go, children: "Note" }));
    drawn("Type", h(Type, { ...own, label: "Name" }));
    drawn("TypeAlone", h(TypeAlone, { ...own, "aria-label": "Find" }));
    drawn("TypeLong", h(TypeLong, { ...own, label: "Notes" }));
    drawn("ChooseLong", h(ChooseLong, { ...own, label: "Skill" }));
  });
});

describe("a field with no label over it", () => {
  test("takes the line's width for words, and a number field keeps its own", () => {
    assert.match(html(h(TypeAlone, { "aria-label": "Find" })), /width:100%/);
    const number = html(h(TypeAlone, { "aria-label": "Bright, ft", number: true }));
    assert.match(number, /[;"]width:88px/);
    assert.doesNotMatch(number, /width:100%/);
  });

  test("stands its value in the middle or at the end where asked", () => {
    const styleOf = (markup: string) => /<input[^>]*style="([^"]*)"/.exec(markup)![1]!;
    assert.match(styleOf(html(h(TypeAlone, { "aria-label": "Letters", valueAt: "middle" }))), /text-align:center/);
    assert.match(styleOf(html(h(TypeAlone, { "aria-label": "Length", valueAt: "end" }))), /text-align:right/);
    assert.doesNotMatch(styleOf(html(h(TypeAlone, { "aria-label": "Find" }))), /text-align/);
  });

  test("has its cross while it holds something, with room for it, and none while empty", () => {
    const field = (value: string, disabled = false) => html(h(TypeAlone, { "aria-label": "Formula", value, disabled, onChange: go, clear: { name: "Clear the formula", onClear: go } }));
    assert.match(field("2d6"), /<input[^>]*padding-right:44px[^>]*>.*<button[^>]*aria-label="Clear the formula"/);
    assert.match(field("2d6", true), /<button[^>]*disabled=""[^>]*aria-label="Clear the formula"|<button[^>]*aria-label="Clear the formula"[^>]*disabled=""/, "off with its field");
    assert.doesNotMatch(field(""), /<button|padding-right/);
  });

  test("says that it is wrong by its red edge and to a screen reader, with no words of its own", () => {
    for (const markup of [html(h(ChooseLong, { "aria-label": "Send to", error: true })), html(h(TypeLong, { "aria-label": "Text", error: true }))]) {
      assert.match(markup, /aria-invalid="true"/);
      assert.ok(markup.includes(KIND_COLORS.danger.edge), markup);
      assert.doesNotMatch(markup, /role="alert"/);
    }
  });
});

test("a pasted text stands in letters of one width, and any other long text does not", () => {
  assert.match(html(h(TypeLong, { copied: true, id: "json" })), /font-family:ui-monospace/);
  assert.doesNotMatch(html(h(TypeLong, { id: "notes" })), /monospace/);
});

test("a long choice in the top bar has a chip's narrow sides", () => {
  assert.match(html(h(ChooseLong, { tight: true, "aria-label": "Map phase" })), /padding:0 8px/);
  assert.match(html(h(ChooseLong, { "aria-label": "Map phase" })), /padding:0 12px/);
});

test("a long choice shows the hand as every choice does, and none while it is off", () => {
  for (const own of [{ "aria-label": "Map phase" }, { label: "Map phase" }]) {
    assert.match(html(h(ChooseLong, own)), /<select[^>]*cursor:pointer/);
    assert.match(html(h(ChooseLong, { ...own, disabled: true })), /<select[^>]*cursor:default/);
    assert.match(html(h(Held, { held: true, children: h(ChooseLong, own) })), /<select[^>]*cursor:default/);
  }
});

describe("a control that a long press opens a menu on", () => {
  const CALM = /-webkit-touch-callout:none;-webkit-user-select:none;user-select:none/;
  test("keeps a finger that holds it from selecting its words, on every kind and in any state", () => {
    for (const Kind of [Act, Main, FillIn, Leave] as readonly typeof Act[]) {
      assert.match(tagOf(html(h(Kind, { onContextMenu: go, children: "Roll" }))), CALM);
      assert.match(tagOf(html(h(Kind, { onContextMenu: go, busy: true, busyWords: "Rolling", children: "Roll" }))), CALM);
    }
    assert.doesNotMatch(html(h(Act, { onClick: go, children: "Roll" })), /user-select/, "any other leaves it to the page");
  });

  test("leaves the hold to the menu where an icon stands alone, and still shows its name on hover and focus", () => {
    const own = { onPointerDown: go, onPointerUp: () => {}, onPointerCancel: () => {}, onClickCapture: () => {} };
    const handlersOf = (props: object) => {
      let found: Record<string, unknown> = {};
      function Probe() {
        const drawn = Press({ kind: "act", face: {}, alone: { icon: "again", name: "Roll again" }, ...own, ...props });
        found = (drawn.props.children as { props: Record<string, unknown> }[])[0]!.props;
        return drawn;
      }
      html(h(Probe));
      return found;
    };
    const menu = handlersOf({ onContextMenu: go });
    const none = handlersOf({});
    for (const name of Object.keys(own) as (keyof typeof own)[]) {
      // Its press tells a finger from a mouse, which presses.test.ts sees on a live control.
      if (name !== "onPointerDown") assert.equal(menu[name], own[name], name);
      assert.notEqual(none[name], own[name], `${name}, with no menu`);
    }
    for (const name of ["onPointerEnter", "onFocus"]) assert.equal(typeof menu[name], "function", name);
  });
});

describe("a held group", () => {
  test("turns every control in it off, in the look of off", () => {
    const controls = [h(Main, { children: "Save" }), h(Act, { children: "Duplicate" }), h(Add, { children: "Add a name" }), h(Leave, { children: "Cancel" }), h(Pill, { children: "Bo" }), h(TurnOn, { on: false, onChange: go, children: "Snap" })];
    for (const control of controls) {
      const tag = tagOf(html(h(Held, { held: true, children: control })));
      assert.ok(/\sdisabled=""/.test(tag), tag);
      assert.ok(tag.includes(`color:${KIND_COLORS.off.words}`), tag);
      assert.ok(!tag.includes("data-taps"), tag);
    }
  });
});

test("an Open says its second line after its words, and nothing of its picture", () => {
  const markup = html(h(Open, { open: false, leading: h("i", { "aria-hidden": true }), detail: "Until dawn", onClick: go, children: "Restrained" }));
  assert.equal(heard(markup), "Restrained Until dawn");
  assert.ok(markup.indexOf("<i ") < markup.indexOf("<svg"), "the picture, then the arrow");
  assert.ok(!markup.includes("aria-describedby"), "the line is in its name already");
});

test("an Open with a name of its own says its second line as what describes it, beside what the screen adds", () => {
  for (const name of [{ "aria-label": "Edit Restrained" }, { "aria-labelledby": "title" }]) {
    const markup = html(h(Open, { ...name, open: false, detail: "Only the DM", "aria-describedby": "more", onClick: go, children: "Restrained" }));
    const ids = /aria-describedby="([^"]*)"/.exec(markup)?.[1]?.split(" ") ?? [];
    assert.equal(ids.length, 2, markup);
    assert.equal(ids[0], "more");
    assert.ok(markup.includes(`id="${ids[1]}"`) && markup.slice(markup.indexOf(`id="${ids[1]}"`)).split("</span>")[0]!.endsWith(">Only the DM"), markup);
  }
});

describe("a row of actions", () => {
  const row = (stand: "over" | "in", props: Parameters<typeof ActionRow>[0]) => heard(html(h(StandContext.Provider, { value: stand, children: h(ActionRow, props) })));
  const main = h(Main, { children: "Save" });
  const leave = h(Leave, { children: "Cancel" });
  const act = h(Act, { children: "Preview" });
  const away = h(Act, { children: "Reset" });

  test("ends in its main over the page, and starts with it in the page", () => {
    assert.equal(row("over", { main, leave, act, away }), "Reset Preview Cancel Save");
    assert.equal(row("in", { main, leave, act, away }), "Save Cancel Preview Reset");
  });

  test("ends in what stands away where there is no main and no way out, on both sides of the page", () => {
    const remove = h(Remove, { asks: "step", onRemove: go, children: "Delete" });
    for (const stand of ["over", "in"] as const) assert.equal(row(stand, { act, away: remove }), "Preview Delete\u2026");
    assert.equal(row("over", { leave, away }), "Reset Cancel");
  });

  test("of two mains makes the one solid whose turn it is, and keeps their order", () => {
    for (const turn of ["first", "second"] as const) {
      const markup = html(h(ActionRow, { turn, main: [h(Main, { key: "a", children: "Save" }), h(Main, { key: "b", solid: true, children: "Place on the map" })] }));
      assert.equal(heard(markup), "Save Place on the map");
      assert.deepEqual([...markup.matchAll(/data-kind="(\w+)"/g)].map((m) => m[1]), turn === "first" ? ["main", "act"] : ["act", "main"], "the row says whose turn it is, and nothing else does");
    }
  });

  test("a Main whose turn is not now has the box of an Act", () => {
    assert.ok(tagOf(html(h(Main, { solid: false, children: "Save" }))).includes(`background-color:${LOOKS.act.rest.backgroundColor}`));
  });
});

describe("an Act that takes a file", () => {
  /** Its box and the field over it. */
  const parts = (own: object = {}) => {
    const markup = html(h(ActFile, { onFiles: go, children: "Choose a map image", ...own }));
    return { markup, box: /<label[^>]*>/.exec(markup)![0], field: /<input[^>]*>/.exec(markup)![0] };
  };

  test("looks like an Act, and its words name the browser's own field over all of it, so a file can be dropped on it", () => {
    const { box, field, markup } = parts({ accept: "image/*", multiple: true, search: "scenes.new.file" });
    const act = tagOf(html(h(Act, { children: "Choose a map image" })));
    for (const own of ['data-kind="act"', "data-taps", `background-color:${LOOKS.act.rest.backgroundColor}`, `border-color:${LOOKS.act.rest.borderColor}`]) assert.ok(box.includes(own) && act.includes(own), own);
    assert.match(box, /class="rvtt-choice"/, "the ring of the field's focus goes on the box");
    assert.match(field, /type="file"/);
    for (const own of ['accept="image/*"', "multiple", 'data-search="scenes.new.file"', "position:absolute", "inset:0", "width:100%", "height:100%"]) assert.ok(field.includes(own), own);
    assert.equal(heard(markup.slice(0, markup.indexOf("</label>"))), "Choose a map image");
  });

  test("busy, or off with a reason, it keeps the focus, and a held group turns it off", () => {
    const busy = parts({ busy: true, busyWords: "Uploading" });
    assert.ok(busy.field.includes('aria-busy="true"') && !busy.field.includes("disabled") && !busy.box.includes("data-taps"));
    const off = parts({ why: "The room is full." });
    assert.ok(off.field.includes('aria-disabled="true"') && !/ disabled/.test(off.field) && off.box.includes("data-off"));
    const id = /aria-describedby="([^"]+)"/.exec(off.field)![1]!;
    assert.ok(off.markup.includes(`<span id="${id}" hidden="">The room is full.</span>`));
    const held = html(h(Held, { held: true, children: h(ActFile, { onFiles: go, children: "Import" }) }));
    assert.match(/<input[^>]*>/.exec(held)![0], / disabled/);
  });
});

test("pills that fill share the free room of their line, and one picked is no wider than one that is not", () => {
  const drawn = html(h(PickAny, { label: "Extras", fill: true, children: [h(Pill, { key: 0, fill: true, children: "Smite" }), h(Pill, { key: 1, fill: true, picked: true, children: "Mark" })] }));
  assert.equal(drawn.match(/flex:1 1 auto/g)?.length, 3, "the group and both pills");
  const [off, on] = [...drawn.matchAll(/padding-inline:([\d.]+)px(?: ([\d.]+)px)?/g)].map((m) => Number(m[1]) + Number(m[2] ?? m[1]));
  assert.equal(off! - on!, 2 * CHECK_ROOM, "the check stands in the room of the sides");
});
