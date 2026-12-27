import { useEffect, useLayoutEffect, useState, type ReactNode } from "react";
import { Act, ActFile, ActionRow, Acts, Add, ChooseCards, ChooseFolded, ChooseLong, ChooseOne, EndsWith, FillIn, Fold, Foot, Go, GoLink, GoRow, Leave, Line, Main, Open, OpenLine, Part, Parts, PickAny, Pill, Remove, RemoveDialog, RemoveStep, Step, SwitchView, TickBox, Together, TurnOn, TurnOnInBar, TurnOnMark, Type, TypeAlone, TypeLong } from "../components/kinds/index.ts";
import { asQuestion } from "../components/kinds/asking.ts";
import { menuLine, type MenuDeed } from "../components/kinds/menuLine.tsx";
import { Press, Sign } from "../components/kinds/Press.tsx";
import { SIGNS } from "../components/kinds/signs.ts";
import { StandContext } from "../components/kinds/stand.ts";
import { Menu } from "../components/Menu.tsx";
import { Popover, usePopover } from "../components/Popover.tsx";
import { paneBodyPadding } from "../components/Sheet.tsx";
import { chromeZoom } from "../features/device/layout.ts";
import { PanelGuideLink } from "../features/guide/GuideLink.tsx";
import { VISUALLY_HIDDEN } from "../lib/a11y.ts";
import { theme } from "../lib/theme.ts";
import { RoomScope, RoomScopeProvider } from "../state/scope.ts";

/**
 * Every kind of control in every state, at `/dev/kit?page=kinds`
 * (components/kinds/index.ts names them). The first of each row works, and
 * the rest hold one state still, so all can be seen and measured at once
 * (e2e/kinds.e2e.ts and e2e/kinds-taps.e2e.ts).
 *
 * `&gray=1` draws a gray bar in place of every word, for the test that a look
 * alone must pass: somebody who has never seen the page says what a tap on
 * each would do. `&scale=1.3` draws it at that interface size.
 *
 * A mouse over a control and a finger on it can't be held still by a prop,
 * so a stylesheet of this page repeats those two rules of globals.css for
 * what is marked with `data-show`.
 */

const HELD = ["hover", "press"]
  .map((name) => `:where([data-show="${name}"]) [data-taps] { background-color: var(--kind-${name}-fill) !important; border-color: var(--kind-${name}-edge) !important; color: var(--kind-${name}-words) !important; box-shadow: var(--kind-${name}-line) !important; }`)
  .join("\n");
const SHEET = `${HELD}
[data-show="focus"] :is([data-kind]:not(.rvtt-choice, [aria-selected="false"]), .rvtt-choice:first-child) { outline: 2px solid var(--rvtt-focus, var(--rvtt-accent, var(--rvtt-base-accent, #f7df00))); outline-offset: var(--rvtt-ring-offset, 2px); }
[data-gray] :is([data-words], label:not(.rvtt-choice, :has(input)), legend, [role="alert"], [id$="-hint"], label:has(input) span:not(:empty, :has(*)), figure p) { -webkit-text-fill-color: transparent; background: #85838c; border-radius: 4px; }
[data-gray] :is(label:not(.rvtt-choice, :has(input)), legend, label:has(input) span:not(:empty, :has(*)), [role="alert"], [id$="-hint"]) { width: fit-content; }
[data-gray] figure :is(input, textarea, select) { -webkit-text-fill-color: transparent; }
[data-gray] ::placeholder { color: transparent; }
[data-gray] :is(h2, figcaption) { visibility: hidden; }`;

/** A sheet of its own, since the app's security rules let no page write a style element. */
function useSheet(): void {
  useLayoutEffect(() => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(SHEET);
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    return () => {
      document.adoptedStyleSheets = document.adoptedStyleSheets.filter((s) => s !== sheet);
    };
  }, []);
}

type Show = "hover" | "press" | "focus";

/** One held state: its name under it, and what globals.css can't be asked for by `show`. */
function Held(props: { name: string; show?: Show; wide?: boolean; children: ReactNode }) {
  return (
    <figure data-state={props.name} data-show={props.show} style={{ margin: 0, display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(1), minWidth: 0, justifyItems: props.wide ? "stretch" : "start", ...(props.wide ? { flex: "1 1 260px", maxWidth: 360 } : { maxWidth: "100%" }) }}>
      <div style={{ minWidth: 0, maxWidth: "100%", ...(props.wide ? null : { display: "flex" }) }}>{props.children}</div>
      <figcaption style={{ fontSize: theme.font.tiny, color: theme.color.textMuted }}>{props.name}</figcaption>
    </figure>
  );
}

const FORCED: readonly [string, Show][] = [
  ["Hover", "hover"],
  ["Pressed", "press"],
  ["Focus", "focus"],
];

/** One kind: what a tap does, one that works, and its held states. */
function Kind(props: { name: string; does: string; wide?: boolean; live: ReactNode; states: readonly (readonly [string, ReactNode])[] }) {
  return (
    <section aria-label={props.name} data-sample={props.name} style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(3), padding: theme.space(4), borderRadius: theme.radius.lg, background: theme.color.surface, minWidth: 0 }}>
      <h2 style={{ margin: 0, fontSize: theme.font.heading }}>
        {props.name}
        <span style={{ fontWeight: theme.weight.regular, fontSize: theme.font.body14, color: theme.color.textMuted }}> {props.does}</span>
      </h2>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "start", gap: theme.space(4), minWidth: 0 }}>
        <Held name="Live" wide={props.wide}>
          {props.live}
        </Held>
        {FORCED.map(([name, show]) => (
          <Held key={name} name={name} show={show} wide={props.wide}>
            {props.live}
          </Held>
        ))}
        {props.states.map(([name, node]) => (
          <Held key={name} name={name} wide={props.wide}>
            {node}
          </Held>
        ))}
      </div>
    </section>
  );
}

const nothing = () => {};

/** Its work takes a moment, as a save over the network does, and long enough for three more presses at a person's pace (e2e/helpers/pace.ts). */
function LiveBusy(props: { as?: "link" | "switch" }) {
  const [busy, setBusy] = useState(false);
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (!busy) return;
    const done = setTimeout(() => {
      setBusy(false);
      setOn((was) => !was);
    }, 3000);
    return () => clearTimeout(done);
  }, [busy]);
  if (props.as === "switch") {
    return (
      <TurnOn on={on} busy={busy} busyWords={on ? "Turning it off" : "Turning it on"} onChange={() => setBusy(true)} help="Heard when your turn starts.">
        Turn sound
      </TurnOn>
    );
  }
  if (props.as === "link") {
    return (
      <Act href="#packed" busy={busy} busyWords="Packing" onClick={() => setBusy(true)}>
        Download
      </Act>
    );
  }
  return (
    <Main busy={busy} busyWords="Saving" onClick={() => setBusy(true)}>
      Save it
    </Main>
  );
}

/** A Remove that says how often it has removed, so a test can tell the two taps apart. */
function LiveRemove() {
  const [gone, setGone] = useState(0);
  return (
    <div data-gone={gone} style={{ display: "flex", maxWidth: "100%" }}>
      <Remove about={String(gone)} onRemove={() => setGone(gone + 1)}>
        Delete
      </Remove>
    </div>
  );
}

function LiveOpen() {
  const [open, setOpen] = useState(false);
  return (
    <Open open={open} onClick={() => setOpen(!open)}>
      Conditions
    </Open>
  );
}

const wholeScreen = () => ({ left: 0, top: 0, right: innerWidth, bottom: innerHeight });

/** A real popover, which sizes to its content: a row of actions must give it a width. */
function LivePopover(props: { children: string; row: ReactNode }) {
  const popover = usePopover({ kind: "dialog" });
  return (
    <>
      <Open {...popover.anchorProps} open={popover.open}>
        {props.children}
      </Open>
      <Popover handle={popover} side="below" flip bound={wholeScreen} label={props.children}>
        <Parts>
          <p style={{ margin: 0, fontSize: theme.font.body14 }}>8:15 in the evening</p>
          {props.row}
        </Parts>
      </Popover>
    </>
  );
}

/** The dots of a header, over the app's own menu. It says how often it has deleted. */
function LiveMenu(props: { busy?: boolean }) {
  const menu = usePopover({ kind: "menu" });
  const [gone, setGone] = useState(0);
  const [hidden, setHidden] = useState(false);
  return (
    <div data-gone={gone}>
      <Open {...menu.anchorProps} open={menu.open} sign="dots">
        More of the Goblin ambush
      </Open>
      <Popover handle={menu} side="below" flip bound={wholeScreen}>
        <Menu
          label="The Goblin ambush"
          onPick={(id) => {
            if (id === "eye") setHidden(!hidden);
            if (id === "delete") setGone(gone + 1);
          }}
          sections={[
            {
              key: "acts",
              items: [
                { id: "copy", kind: "act", title: "Duplicate", icon: "copy" },
                { id: "eye", kind: "act", title: hidden ? "Show to players" : "Hide from players", players: hidden ? "show" : "hide" },
                { id: "split", kind: "act", title: "Split the fight\u2026", disabled: true, description: "No fight is under way." },
              ],
            },
            { key: "remove", separator: true, items: [{ id: "delete", kind: "remove", title: "Delete encounter", about: "ambush", ...(props.busy === undefined ? null : { busy: props.busy, busyWords: "Deleting" }) }] },
          ]}
        />
      </Popover>
    </div>
  );
}

/** One line as the menu draws it, held in a state. It works in the menu under Open. */
function MenuLine(props: MenuDeed & { off?: boolean; armed?: boolean }) {
  const { marks, style, words } = menuLine(props, props);
  return (
    <div role="menu" aria-label="A menu" style={{ display: "grid" }}>
      <div role="menuitem" tabIndex={-1} aria-disabled={props.off || undefined} aria-busy={props.busy || undefined} {...marks} style={style}>
        {words}
      </div>
    </div>
  );
}

function LiveOpenLine(props: { open?: boolean; disabled?: boolean; value?: string }) {
  const [open, setOpen] = useState(props.open === true);
  return (
    <OpenLine open={open} onClick={() => setOpen(!open)} disabled={props.disabled} value={props.value ?? "Pass or fail shown"}>
      Players see
    </OpenLine>
  );
}

function LiveFolds() {
  const [open, setOpen] = useState<readonly string[]>([]);
  const fold = (title: string) => ({ title, open: open.includes(title), onToggle: () => setOpen(open.includes(title) ? open.filter((t) => t !== title) : [...open, title]) });
  return (
    <div>
      <Fold {...fold("Table display")} value="1 screen">
        <TurnOn on onChange={nothing}>
          Show who has a turn
        </TurnOn>
        <Type label="Name of the screen" />
      </Fold>
      <Fold {...fold("Player link")} keep>
        <Type label="Words with it" />
      </Fold>
    </div>
  );
}

const VIEWS = [
  { value: "party", label: "Party" },
  { value: "monsters", label: "Monsters" },
  { value: "log", label: "Log" },
] as const;

function LiveView() {
  const [view, setView] = useState<"party" | "monsters" | "log">("party");
  return <SwitchView label="Panels" views={VIEWS} value={view} onChange={setView} />;
}

const LIGHTS = [
  { value: "dark", label: "Dark" },
  { value: "light", label: "Light" },
  { value: "auto", label: "Auto" },
] as const;

const ADV = [
  { value: "adv", label: "Adv" },
  { value: "dis", label: "Dis" },
] as const;

function LiveChoice(props: { empty?: boolean; fill?: boolean; disabled?: boolean }) {
  const [value, setValue] = useState<"dark" | "light" | "auto" | null>(props.empty ? null : "dark");
  if (props.empty) return <ChooseOne label="Light, or none" choices={LIGHTS} value={value} onChange={setValue} onClear={() => setValue(null)} disabled={props.disabled} />;
  return <ChooseOne label="Theme" choices={LIGHTS} value={value} onChange={setValue} fill={props.fill} disabled={props.disabled} />;
}

function LiveNextRoll() {
  const [value, setValue] = useState<"adv" | "dis" | null>(null);
  return <ChooseOne label="Next roll" choices={ADV} value={value} onChange={setValue} onClear={() => setValue(null)} />;
}

/** What a pick does to somebody has its own color, and what it does to nobody has the usual one. */
const EFFECTS = [
  { value: "hurt", label: "Damage", sign: "\u2212", effect: "harm" },
  { value: "heal", label: "Heal", sign: "+", effect: "heal" },
  { value: "temp", label: "Temp HP", sign: "T" },
  { value: "set", label: "Set", title: "Set HP", sign: "=" },
] as const;

function LiveEffects(props: { folded?: "word" | "sign"; start?: (typeof EFFECTS)[number]["value"] | null }) {
  const [value, setValue] = useState<(typeof EFFECTS)[number]["value"] | null>(props.start === undefined ? "hurt" : props.start);
  const own = { label: "What the number does", choices: EFFECTS, value, onChange: setValue };
  return props.folded ? <ChooseFolded {...own} short={props.folded === "sign"} /> : <ChooseOne {...own} fill />;
}

const LONG_NAME = "Bartholomew Featherstonehaugh of the Silver Marches";
/** As long as a name can be, with no space to break it at. */
const ONE_WORD = "Featherstonehaugh".repeat(5).slice(0, 80);

function LivePills() {
  const [inIt, setIn] = useState<readonly string[]>(["Mara"]);
  return (
    <PickAny label="Who rolls">
      {["Mara", "Bo", "Thistle"].map((name) => (
        <Pill key={name} picked={inIt.includes(name)} onClick={() => setIn(inIt.includes(name) ? inIt.filter((n) => n !== name) : [...inIt, name])}>
          {name}
        </Pill>
      ))}
    </PickAny>
  );
}

const SOUND = { on: "volume", off: "muted" } as const;
/** Who sees a roll: the eye keeps its meaning, so it is crossed while Secret is on. */
const SECRET = { on: "hidden", off: "shown" } as const;

function LiveSwitch(props: { place: "line" | "bar" | "words" | "mark" }) {
  const [on, setOn] = useState(false);
  if (props.place === "bar") {
    return (
      <TurnOnInBar icons={SOUND} on={on} onChange={setOn}>
        Sound
      </TurnOnInBar>
    );
  }
  if (props.place === "words") {
    return (
      <TurnOnInBar on={on} onChange={setOn}>
        Snap
      </TurnOnInBar>
    );
  }
  if (props.place === "mark") {
    return (
      <TurnOnMark icon="notes" on={on} onChange={setOn}>
        Note
      </TurnOnMark>
    );
  }
  return (
    <TurnOn on={on} onChange={setOn} help="Heard when your turn starts.">
      Turn sound
    </TurnOn>
  );
}

function LiveTick() {
  const [on, setOn] = useState(false);
  return <TickBox label="Hidden from players while placing" checked={on} onChange={setOn} />;
}

function LiveStep() {
  const [value, setValue] = useState(3);
  return <Step label="How many" value={value} min={1} max={8} onChange={setValue} />;
}

const SIZES = ["Tiny", "Small", "Medium", "Large", "Huge", "Gargantuan"];

function LiveSize() {
  const [value, setValue] = useState(2);
  return <Step label="Size" value={value} min={0} max={SIZES.length - 1} words={(v) => SIZES[v]!} onChange={setValue} />;
}

function LiveCards(props: { titled?: boolean }) {
  const [value, setValue] = useState<"fog" | "open">("fog");
  return (
    <ChooseCards<"fog" | "open">
      legend="Players start with"
      titled={props.titled}
      value={value}
      options={[
        { value: "fog", label: "Fog", help: "They see what you clear." },
        { value: "open", label: "The whole map", help: "Nothing is hidden." },
      ]}
      onChange={setValue}
    />
  );
}

const SAVES = [{ words: "Save" }, { words: "Saved" }] as const;
const PLACES = [{ words: "Place on the map" }, { words: "Place on the map", players: "show" }] as const;

/**
 * Two steps side by side: saving moves the solid look to the next one and
 * changes its own words. The eye on Place comes and goes too, as where a
 * switch over the row says whether players see what is placed.
 */
function LiveSteps() {
  const [saved, setSaved] = useState(false);
  return (
    <ActionRow
      turn={saved ? "second" : "first"}
      main={[
        <Main key="save" faces={SAVES} why={saved ? "Everything is saved." : undefined} onClick={() => setSaved(true)}>
          {saved ? "Saved" : "Save"}
        </Main>,
        <Main key="place" faces={PLACES} players={saved ? "show" : undefined} onClick={() => setSaved(false)}>
          Place on the map
        </Main>,
      ]}
    />
  );
}

function LiveStepAsk() {
  const [asks, setAsks] = useState(false);
  return (
    <Part>
      <Remove asks="step" aria-expanded={asks} onRemove={() => setAsks(true)}>
        Delete the scene
      </Remove>
      {asks ? (
        <RemoveStep about="the scene" lost="The scene, its fog and its 3 notes are gone for good." onLeave={() => setAsks(false)} onRemove={() => setAsks(false)}>
          Delete the scene
        </RemoveStep>
      ) : null}
    </Part>
  );
}

/** `fails` has a deed the server takes its time over and refuses, so the question is there again to answer. */
function LiveDialogAsk(props: { fails?: boolean }) {
  const [asks, setAsks] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!busy) return;
    const done = setTimeout(() => setBusy(false), 1500);
    return () => clearTimeout(done);
  }, [busy]);
  const [left, setLeft] = useState("");
  const close = (by: string) => {
    setAsks(false);
    setLeft(by);
  };
  return (
    <div data-left={left} style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)" }}>
      <Remove asks="step" onRemove={() => setAsks(true)}>
        Delete scene
      </Remove>
      {asks ? (
        <RemoveDialog about="the-drowned-abbey" title="Delete The Drowned Abbey?" busy={busy} busyWords="Deleting" lost="Its creatures, fog and drawings go with it." onLeave={() => close("cancel")} onRemove={() => (props.fails ? setBusy(true) : close("deed"))}>
          Delete scene
        </RemoveDialog>
      ) : null}
    </div>
  );
}

/** A condition's icon, as the map draws one. */
function Picture() {
  return (
    <svg aria-hidden width={26} height={26} viewBox="0 0 26 26" style={{ flex: "none" }}>
      <circle cx={13} cy={13} r={13} fill={theme.color.danger} />
    </svg>
  );
}

/** All a row can hold at once: what is left for the name is what its controls must not take. */
function PictureRow() {
  return (
    <GoRow
      onClick={nothing}
      detail="AC 15"
      leading={<span style={{ width: 40, height: 40, borderRadius: theme.radius.md, background: theme.color.softFill }} />}
      beside={[
        <Remove key="r" about="goblin-boss" onRemove={nothing} alone>
          Delete Goblin Boss
        </Remove>,
        <Open key="o" open={false} sign="dots">
          More for Goblin Boss
        </Open>,
      ]}
    >
      Goblin Boss
    </GoRow>
  );
}

const cancel = <Leave onClick={nothing}>Cancel</Leave>;
const send = (
  <Main players="show" onClick={nothing}>
    Send
  </Main>
);

const KINDS: readonly Parameters<typeof Kind>[0][] = [
  {
    name: "Main",
    does: "does what this area is for",
    live: <Main onClick={nothing}>Save</Main>,
    states: [
      ["Off", <Main disabled>Save</Main>],
      [
        "Busy",
        <Main busy busyWords="Saving">
          Save
        </Main>,
      ],
      [
        "Rest, may be busy",
        <Main busy={false} busyWords="Saving">
          Save
        </Main>,
      ],
      ["Works for a moment", <LiveBusy />],
      ["Off, and keeps the focus", <Main why="Type a name first.">Save</Main>],
      ["Its turn not yet", <Main solid={false}>Save</Main>],
      ["Shows players", <Main players="show">Place on the map</Main>],
    ],
  },
  {
    name: "Act",
    does: "does something now",
    live: <Act onClick={nothing}>Duplicate</Act>,
    states: [
      ["Off", <Act disabled>Duplicate</Act>],
      [
        "Busy",
        <Act busy busyWords="Copying">
          Duplicate
        </Act>,
      ],
      ["A link that works for a moment", <LiveBusy as="link" />],
      ["With an icon", <Act icon="image">{"Change image\u2026"}</Act>],
      [
        "With an icon, busy",
        <Act icon="image" busy busyWords="Uploading">
          {"Change image\u2026"}
        </Act>,
      ],
      ["Hides from players", <Act players="hide">Hide</Act>],
      [
        "Quiet",
        <Act quiet icon="copy">
          Copy join link
        </Act>,
      ],
      [
        "Quiet, off",
        <Act quiet icon="copy" disabled>
          Copy join link
        </Act>,
      ],
      [
        "Quiet, busy",
        <Act quiet icon="copy" busy busyWords="Copying">
          Copy join link
        </Act>,
      ],
      [
        "Alone in a bar",
        <Act icon="undo" alone="boxed">
          Undo
        </Act>,
      ],
      [
        "Alone in a row",
        <Act icon="edit" alone="bare">
          Rename
        </Act>,
      ],
      ["Takes a file", <ActFile accept="image/*" onFiles={nothing}>Choose a map image</ActFile>],
      [
        "Takes a file, off with a reason",
        <ActFile icon="image" why="The room is full." onFiles={nothing}>
          Choose a map image
        </ActFile>,
      ],
      [
        "Takes a file, busy",
        <ActFile busy busyWords="Uploading" onFiles={nothing}>
          Choose a map image
        </ActFile>,
      ],
    ],
  },
  {
    name: "Remove",
    does: "takes something away, and asks first",
    live: <LiveRemove />,
    states: [
      ["Armed", <Press kind="remove" state="armed" face={{ before: <Sign name={SIGNS.bin} />, words: asQuestion("Delete") }} others={[{ before: <Sign name={SIGNS.bin} />, words: "Delete" }]} />],
      [
        "Off",
        <Remove about="the scene" onRemove={nothing} disabled>
          Delete
        </Remove>,
      ],
      [
        "Busy",
        <Remove about="the scene" onRemove={nothing} busy busyWords="Deleting">
          Delete
        </Remove>,
      ],
      [
        "A person leaves",
        <Remove about="the scene" onRemove={nothing} sign="door">
          Sign out
        </Remove>,
      ],
      [
        "A password changes",
        <Remove onRemove={nothing} sign="key" asks="step">
          Change the password
        </Remove>,
      ],
      [
        "A link is replaced",
        <Remove onRemove={nothing} sign="link" asks="step">
          Replace the DM link
        </Remove>,
      ],
      [
        "Ends what is under way",
        <Remove about="the fight" onRemove={nothing} sign="flag">
          End the fight
        </Remove>,
      ],
      [
        "Marks a creature dead",
        <Remove onRemove={nothing} sign="dead" asks="undo">
          Mark dead
        </Remove>,
      ],
      [
        "Quiet",
        <Remove onRemove={nothing} quiet sign="dead" asks="undo">
          Mark dead
        </Remove>,
      ],
      ["The longest that asks here", <Remove about="the password" onRemove={nothing}>Change the password</Remove>],
      ["With a long name", <Remove about="bartholomew" onRemove={nothing}>Delete Bartholomew Featherstonehaugh</Remove>],
      [
        "Alone in a row",
        <Remove about="the scene" onRemove={nothing} alone>
          Delete Goblin
        </Remove>,
      ],
      [
        "Alone, busy",
        <Remove about="the scene" onRemove={nothing} alone busy busyWords="Deleting">
          Delete Goblin
        </Remove>,
      ],
      ["Alone, armed", <Press kind="removeIcon" state="armed" face={{}} alone={{ icon: SIGNS.check, name: "Delete Goblin?" }} />],
    ],
  },
  {
    name: "Act, a line of a menu",
    does: "as the app's menu draws it",
    wide: true,
    live: <MenuLine kind="act" title="Duplicate" icon="copy" />,
    states: [
      ["Off", <MenuLine kind="act" title="Duplicate" icon="copy" off />],
      ["Busy", <MenuLine kind="act" title="Duplicate" icon="copy" busy />],
      ["Without an icon", <MenuLine kind="act" title="Duplicate" />],
      ["Shows players", <MenuLine kind="act" title="Show to players" players="show" />],
    ],
  },
  {
    name: "Remove, a line of a menu",
    does: "asks in its own place too, and the menu stays",
    wide: true,
    live: <MenuLine kind="remove" title="Delete encounter" />,
    states: [
      ["Armed", <MenuLine kind="remove" title="Delete encounter" armed />],
      ["Off", <MenuLine kind="remove" title="Delete encounter" off />],
      ["Busy", <MenuLine kind="remove" title="Delete encounter" busy />],
      ["Asks in a step", <MenuLine kind="remove" title="Delete encounter" asks="step" />],
      ["A person leaves", <MenuLine kind="remove" title="Remove from the table" sign="door" />],
    ],
  },
  { name: "Leave", does: "backs out, and saves and deletes nothing", live: cancel, states: [["Off", <Leave disabled>Cancel</Leave>], ["Back", <Leave sign="back">Back</Leave>], ["Close", <Leave sign="close">Close</Leave>], ["Folds what is over it", <Leave folds>Hide the player link</Leave>]] },
  { name: "Add", does: "puts in an empty place to fill", live: <Add onClick={nothing}>Add a name</Add>, states: [["Off", <Add why="A list holds at most 8 names.">Add a name</Add>]] },
  {
    name: "Open",
    does: "shows or hides more right here",
    live: <LiveOpen />,
    states: [
      ["Open", <Open open>Conditions</Open>],
      [
        "With a picture",
        <Open open={false} leading={<Picture />}>
          Prone
        </Open>,
      ],
      [
        "With a picture and a second line",
        <Open open={false} leading={<Picture />} detail="Until the end of Thorn's next turn">
          Restrained
        </Open>,
      ],
      [
        "With a second line, off",
        <Open open={false} disabled detail="Hidden from players">
          Blinded
        </Open>,
      ],
      [
        "Off",
        <Open open={false} disabled>
          Conditions
        </Open>,
      ],
      [
        "A popover with a row of actions",
        <LivePopover
          row={
            <ActionRow
              main={<Main onClick={nothing}>Set the time</Main>}
              leave={cancel}
            />
          }
        >
          Time
        </LivePopover>,
      ],
      [
        "A popover with more than fits a phone",
        <LivePopover
          row={
            <ActionRow
              main={send}
              leave={cancel}
              act={
                <>
                  <Act onClick={nothing}>Preview for everyone</Act>
                  <Act onClick={nothing}>Duplicate</Act>
                </>
              }
            />
          }
        >
          Hand out
        </LivePopover>,
      ],
      [
        "A popover with what asks",
        <LivePopover
          row={
            <>
              <LiveRemove />
              <LiveStepAsk />
            </>
          }
        >
          Scene
        </LivePopover>,
      ],
      [
        "Dots over a menu",
        <LiveMenu />,
      ],
      [
        "Who sees it",
        <Open open={false} players="see">
          Everyone
        </Open>,
      ],
      [
        "Who sees it, nobody",
        <Open open={false} players="none">
          Only you
        </Open>,
      ],
      [
        "Dots of a row",
        <Open open={false} sign="dots">
          More for Goblin
        </Open>,
      ],
      [
        "Dots, open",
        <Open open sign="dots" menu="menu">
          More for Goblin
        </Open>,
      ],
      [
        "Its own icon alone",
        <Open open={false} icon="conditions" alone="bare">
          Conditions
        </Open>,
      ],
      [
        "Its own icon alone, open",
        <Open open icon="conditions" alone="bare">
          Conditions
        </Open>,
      ],
    ],
  },
  { name: "Open, a line", does: "a part that folds", wide: true, live: <LiveOpenLine />, states: [
      ["Open", <LiveOpenLine open />],
      ["Off", <LiveOpenLine disabled />],
      ["With a long name", <LiveOpenLine value={ONE_WORD} />],
      ["Two parts that fold", <LiveFolds />],
      [
        "With an empty list",
        <div style={{ paddingInline: theme.space(4) }}>
          <Fold title="Notes" open onToggle={nothing}>
            <Together>
              <Line>
                <Add onClick={nothing}>Note</Add>
              </Line>
            </Together>
          </Fold>
        </div>,
      ],
    ],
  },
  {
    name: "Go",
    does: "takes you to something else",
    live: <Go onClick={nothing}>Stat block</Go>,
    states: [
      [
        "You are here",
        <Go here onClick={nothing}>
          Stat block
        </Go>,
      ],
      ["Off", <Go disabled>Stat block</Go>],
      [
        "As somebody else sees it",
        <Go icon="person" onClick={nothing}>
          View as Mara
        </Go>,
      ],
      [
        "Out of the app",
        <Go href="https://example.com" out>
          Rules
        </Go>,
      ],
      [
        "In a sentence",
        <p style={{ margin: 0, fontSize: theme.font.body14 }}>
          <span data-words="">The guide says more in </span>
          <GoLink onClick={nothing}>Fights</GoLink>
          <span data-words="">.</span>
        </p>,
      ],
    ],
  },
  {
    name: "Go, a row",
    does: "one thing in a list",
    wide: true,
    live: (
      <GoRow onClick={nothing} detail="12 of 17 HP">
        Mara
      </GoRow>
    ),
    states: [
      [
        "You are here",
        <GoRow here onClick={nothing} detail="12 of 17 HP">
          Mara
        </GoRow>,
      ],
      [
        "Off",
        <GoRow onClick={nothing} why="Not on this scene">
          Mara
        </GoRow>,
      ],
      [
        "Busy",
        <GoRow onClick={nothing} busy busyWords="Opening" detail="12 of 17 HP">
          Mara
        </GoRow>,
      ],
      [
        "You are here, busy",
        <GoRow here onClick={nothing} busy busyWords="Opening" detail="12 of 17 HP">
          Mara
        </GoRow>,
      ],
      [
        "Two more beside it",
        <GoRow
          onClick={nothing}
          detail="AC 15"
          beside={[
            <Remove key="r" about="goblin" onRemove={nothing} alone>
              Delete Goblin
            </Remove>,
            <Open key="o" open={false} sign="dots">
              More for Goblin
            </Open>,
          ]}
        >
          Goblin
        </GoRow>,
      ],
      ["A picture, a bin and dots", <PictureRow />],
      [
        "In an index",
        <GoRow index onClick={nothing}>
          Goblin
        </GoRow>,
      ],
      [
        "A line of a menu",
        <GoRow line onClick={nothing}>
          Rules
        </GoRow>,
      ],
      [
        "A line of a menu, out of the app",
        <GoRow line out onClick={nothing}>
          DM guide
        </GoRow>,
      ],
      [
        "With a key",
        <GoRow keys={{ title: "View (I)", aria: "I" }} onClick={nothing}>
          View
        </GoRow>,
      ],
    ],
  },
  { name: "Switch view", does: "shows another part in the same place", wide: true, live: <LiveView />, states: [] },
  {
    name: "Choose one",
    does: "moves the pick",
    live: <LiveChoice />,
    states: [
      ["Off", <LiveChoice disabled />],
      ["May be empty", <LiveChoice empty />],
      ["May be empty, one picked", <ChooseOne label="Next roll" choices={ADV} value="adv" onChange={nothing} onClear={nothing} />],
      ["May be empty, off", <ChooseOne label="Next roll" choices={ADV} value="adv" onChange={nothing} onClear={nothing} disabled />],
    ],
  },
  {
    name: "Choose one, folded",
    does: "moves the pick where the frame has no room",
    live: <LiveEffects folded="word" />,
    states: [
      ["Its sign alone", <LiveEffects folded="sign" />],
      ["One that heals", <LiveEffects folded="word" start="heal" />],
      ["A usual one", <LiveEffects folded="word" start="temp" />],
      ["None picked", <LiveEffects folded="word" start={null} />],
    ],
  },
  {
    name: "Choose one, a column",
    does: "fills its column",
    wide: true,
    live: <LiveChoice fill />,
    states: [
      [
        "Four",
        <ChooseOne
          label="Kind of scene"
          fill
          value="a"
          onChange={nothing}
          choices={[
            { value: "a", label: "Image" },
            { value: "b", label: "Builder" },
            { value: "c", label: "Dungeon" },
            { value: "d", label: "Blank" },
          ]}
        />,
      ],
      [
        "Three, of two words",
        <ChooseOne
          label="Who can read it"
          fill
          value="dm"
          onChange={nothing}
          choices={[
            { value: "dm", label: "DM only" },
            { value: "all", label: "Everyone" },
            { value: "member", label: "One player" },
          ]}
        />,
      ],
      ["Four, of their own widths, one that hurts", <LiveEffects />],
      ["One that heals", <LiveEffects start="heal" />],
      ["Six", <ChooseOne label="Ability" fill value="STR" onChange={nothing} choices={["STR", "DEX", "CON", "INT", "WIS", "CHA"].map((a) => ({ value: a, label: a }))} />],
      ["Each explained", <LiveCards />],
      [
        "Each explained, named by the title",
        <Part title="Players start with" level={4}>
          <LiveCards titled />
        </Part>,
      ],
      [
        "A long list",
        <ChooseLong label="Skill" defaultValue="stealth">
          <option value="stealth">Stealth</option>
          <option value="sleight">Sleight of Hand</option>
        </ChooseLong>,
      ],
    ],
  },
  {
    name: "Pick any",
    does: "puts one of many in or out",
    live: <LivePills />,
    states: [
      ["Off", <Pill disabled>Bo</Pill>],
      [
        "In, and off",
        <Pill disabled picked>
          Bo
        </Pill>,
      ],
      ["Takes it out", <Pill out>Goblin</Pill>],
      [
        "With accents and tails",
        <Pill picked onClick={nothing}>
          Ágnes Őrgyű
        </Pill>,
      ],
      ["With a long name", <Pill onClick={nothing}>{LONG_NAME}</Pill>],
      [
        "With a long name, in",
        <Pill picked onClick={nothing}>
          {LONG_NAME}
        </Pill>,
      ],
      ["With a long name, goes out", <Pill out>{LONG_NAME}</Pill>],
      [
        "In a line of text",
        <span style={{ fontSize: theme.font.small, lineHeight: theme.leading.body }}>
          Rolls:{" "}
          <Pill picked onClick={nothing}>
            Mara
          </Pill>{" "}
          and nobody else
        </span>,
      ],
    ],
  },
  {
    name: "Turn on",
    does: "turns one thing on or off",
    wide: true,
    live: <LiveSwitch place="line" />,
    states: [
      [
        "On",
        <TurnOn on busy={false} busyWords="Turning it off" onChange={nothing} help="Heard when your turn starts.">
          Turn sound
        </TurnOn>,
      ],
      [
        "Off for now",
        <TurnOn on={false} onChange={nothing} why="This device plays no sound.">
          Turn sound
        </TurnOn>,
      ],
      [
        "On, and off for now",
        <TurnOn on onChange={nothing} why="This device plays no sound.">
          Turn sound
        </TurnOn>,
      ],
      [
        "Busy",
        <TurnOn on busy busyWords="Turning it off" onChange={nothing} help="Heard when your turn starts.">
          Turn sound
        </TurnOn>,
      ],
      ["Works for a moment", <LiveBusy as="switch" />],
      [
        "With a long word",
        <TurnOn on busy={false} busyWords="Turning it off" onChange={nothing} help="Heard by everyone.">
          Featherstonehaugh speaks
        </TurnOn>,
      ],
      ["In a form that waits", <LiveTick />],
    ],
  },
  {
    name: "Turn on, in a bar",
    does: "the same among other boxes",
    live: <LiveSwitch place="bar" />,
    states: [
      [
        "On",
        <TurnOnInBar icons={SOUND} on onChange={nothing}>
          Sound
        </TurnOnInBar>,
      ],
      [
        "Off for now",
        <TurnOnInBar icons={SOUND} on={false} disabled onChange={nothing}>
          Sound
        </TurnOnInBar>,
      ],
      [
        "On, and off for now",
        <TurnOnInBar icons={SOUND} on disabled onChange={nothing}>
          Sound
        </TurnOnInBar>,
      ],
      [
        "Who sees it",
        <TurnOnInBar icons={SECRET} on={false} onChange={nothing}>
          Secret
        </TurnOnInBar>,
      ],
      [
        "Who sees it, only the DM",
        <TurnOnInBar icons={SECRET} on onChange={nothing}>
          Secret
        </TurnOnInBar>,
      ],
      [
        "Beside a pick that may be empty",
        <span style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
          <LiveNextRoll />
          <TurnOnInBar icons={SECRET} patched on={false} onChange={nothing}>
            Secret
          </TurnOnInBar>
        </span>,
      ],
      [
        "The same, on",
        <TurnOnInBar icons={SECRET} patched on onChange={nothing}>
          Secret
        </TurnOnInBar>,
      ],
      ["Without two icons", <LiveSwitch place="words" />],
      [
        "Without two icons, on",
        <TurnOnInBar on onChange={nothing}>
          Snap
        </TurnOnInBar>,
      ],
      [
        "Without two icons, off for now",
        <TurnOnInBar on disabled onChange={nothing}>
          Snap
        </TurnOnInBar>,
      ],
      ["In a text's bar", <LiveSwitch place="mark" />],
      [
        "In a text's bar, on",
        <TurnOnMark icon="notes" on onChange={nothing}>
          Note
        </TurnOnMark>,
      ],
    ],
  },
  {
    name: "Type",
    does: "takes words or a number",
    wide: true,
    live: <Type label="Name" placeholder="The Drowned Abbey" />,
    states: [
      ["Wrong", <Type label="Difficulty" defaultValue="99" error="Between 1 and 30." />],
      ["Off", <Type label="Name" disabled defaultValue="The Drowned Abbey" hint="Only the DM can change it." />],
      ["Several lines", <TypeLong label="Notes" />],
      ["Named by its line", <TypeAlone aria-label="Find a monster" placeholder="Find a monster" />],
    ],
  },
  { name: "Fill in", does: "types a ready value", live: <FillIn onClick={nothing}>d20</FillIn>, states: [["Off", <FillIn disabled>d20</FillIn>]] },
  {
    name: "Step",
    does: "moves one number",
    live: <LiveStep />,
    states: [
      ["At its limit", <Step label="How many" value={1} min={1} max={8} onChange={nothing} />],
      ["Off", <Step label="How many" value={3} min={1} max={8} disabled onChange={nothing} />],
      ["In words", <LiveSize />],
      ["In words, off", <Step label="Size" value={5} min={0} max={5} words={(v) => SIZES[v]!} disabled onChange={nothing} />],
      ["By more than one", <Step label="Elevation" value={10} by={5} unit="ft" min={-500} max={500} onChange={nothing} />],
    ],
  },
];

/** The rows of actions, over the page and in it, narrow as a phone and wide as a dialog. */
const ROWS: readonly (readonly [string, ReactNode])[] = [
  ["Two", <ActionRow main={send} leave={cancel} />],
  ["Alone", <ActionRow main={send} />],
  [
    "With an act",
    <ActionRow
      main={send}
      leave={cancel}
      act={<Act onClick={nothing}>Preview</Act>}
    />,
  ],
  [
    "A remove beside an act",
    <ActionRow
      act={<Act onClick={nothing}>Keep them</Act>}
      away={
        <Remove asks="step" onRemove={nothing}>
          Delete
        </Remove>
      }
    />,
  ],
  [
    "A remove alone in a line",
    <Part>
      <Line>
        <Remove asks="step" onRemove={nothing}>
          Delete
        </Remove>
      </Line>
    </Part>,
  ],
  [
    "Two removes in one row",
    <div style={{ display: "flex", gap: theme.space(2) }}>
      <div style={{ flex: "1 1 auto" }}>
        <Line>
          <Remove asks="step" sign="door" onRemove={nothing}>
            Sign out
          </Remove>
        </Line>
      </div>
      <Remove asks="step" onRemove={nothing}>
        Remove
      </Remove>
    </div>,
  ],
  [
    "A remove alone in a part",
    <Part>
      <Act onClick={nothing}>Keep them</Act>
      <Remove asks="step" onRemove={nothing}>
        Delete
      </Remove>
    </Part>,
  ],
  ["Two steps", <LiveSteps />],
  [
    "A number and a bin",
    <Line>
      <span style={{ flex: "1 1 auto", minWidth: 0 }}>Goblin</span>
      <Line>
        <Step label="How many" value={3} min={1} max={8} onChange={nothing} />
        <Remove about="goblin" onRemove={nothing} alone>
          Take out Goblin
        </Remove>
      </Line>
    </Line>,
  ],
  [
    "A bin beside words without a box",
    <Together>
      <Line>
        <Add onClick={nothing}>Note</Add>
        <Remove about="the list" onRemove={nothing} alone>
          Delete the list
        </Remove>
      </Line>
      <Line>
        <Remove about="the entry" onRemove={nothing} alone>
          Delete the entry
        </Remove>
        <Go onClick={nothing}>Journal</Go>
      </Line>
    </Together>,
  ],
  [
    "A value and what helps it",
    <Line>
      <span style={{ flex: "1 1 auto", minWidth: 0 }}>Hit Points</span>
      <Remove onRemove={nothing} quiet sign="dead" asks="undo">
        Mark dead
      </Remove>
    </Line>,
  ],
  [
    "A group",
    <Acts>
      <Act onClick={nothing}>{"Show a handout\u2026"}</Act>
      <Act players="show" onClick={nothing}>
        Bring everyone here
      </Act>
    </Acts>,
  ],
  [
    "A group beside a main",
    <ActionRow
      main={send}
      leave={cancel}
      act={
        <>
          <Act onClick={nothing}>Preview for everyone</Act>
          <Act onClick={nothing}>Duplicate</Act>
          <Act onClick={nothing}>Copy link</Act>
        </>
      }
    />,
  ],
  [
    "A group with a remove",
    <ActionRow
      leave={cancel}
      act={
        <>
          <Act onClick={nothing}>Preview for everyone</Act>
          <Act onClick={nothing}>Duplicate</Act>
          <Remove about="the scene" onRemove={nothing}>Delete</Remove>
        </>
      }
    />,
  ],
  [
    "A way out and a remove",
    <ActionRow
      act={<Leave onClick={nothing}>Done</Leave>}
      away={
        <Remove about="the light" onRemove={nothing}>
          Delete
        </Remove>
      }
    />,
  ],
  ["Only a way out", <ActionRow leave={<Leave onClick={nothing}>Done</Leave>} />],
  [
    "A question",
    <RemoveStep about="the scene" lost="The scene, its fog and its 3 notes are gone for good." onLeave={nothing} onRemove={nothing}>
      Delete the scene
    </RemoveStep>,
  ],
  ["Asks in a step", <LiveStepAsk />],
  ["Asks over the page", <LiveDialogAsk />],
  ["Asks over the page, and fails", <LiveDialogAsk fails />],
];

function Rows(props: { stand: "over" | "in"; width: number }) {
  const name = `${props.stand === "over" ? "Over the page" : "In the page"}, ${props.width} px`;
  return (
    <section aria-label={name} data-rows={props.stand} data-width={props.width} style={{ padding: theme.space(4), borderRadius: theme.radius.lg, background: theme.color.surface, minWidth: 0, width: "100%", maxWidth: props.width + 2 * theme.space(4) }}>
      <StandContext.Provider value={props.stand}>
        <Parts>
          <h2 style={{ margin: 0, fontSize: theme.font.heading }}>{name}</h2>
          {ROWS.map(([row, node]) => (
            <div key={row} data-row={row}>
              {node}
            </div>
          ))}
        </Parts>
      </StandContext.Provider>
    </section>
  );
}

/** A page shorter than its panel, which grows by a line at a tap. A notice over it goes with the second line, and comes back with every third, and a view that is away has a Foot of its own. */
function ShortPage() {
  const pad = theme.space(4);
  const [lines, setLines] = useState(1);
  return (
    // Around it a frame that is never meant to scroll, as a sheet is.
    <div data-frame="" style={{ position: "relative", overflow: "hidden", minWidth: 0, width: "100%", maxWidth: 372 }}>
      <section aria-label="A short page" data-short="" data-pane-body="" style={{ ...paneBodyPadding(pad, pad, pad), height: 420, overflowY: "auto", padding: pad, borderRadius: theme.radius.lg, background: theme.color.surface }}>
        <EndsWith end={<PanelGuideLink section="scenes" panel="Scenes" />}>
          <div>
            {lines % 3 === 1 ? <p style={{ margin: 0, paddingBottom: pad }}>A fight is on.</p> : null}
            <Parts>
              <Part title="In this fight">
                {Array.from({ length: lines }, (_, i) => (
                  // Each in a box of its own, so its unseen words lie as far down as it does.
                  <Together key={i}>
                    <GoRow busy={false} busyWords="Opening" onClick={() => setLines(lines + 1)}>
                      {`Goblin ${i + 1}`}
                    </GoRow>
                  </Together>
                ))}
              </Part>
              <Remove about="the fight" onRemove={nothing}>End fight</Remove>
              <div>
                Round 3
                <span data-late="" tabIndex={-1} style={VISUALLY_HIDDEN}>
                  , two creatures wait
                </span>
              </div>
              <Foot>
                <ActionRow main={send} />
              </Foot>
            </Parts>
          </div>
        </EndsWith>
        <div hidden data-away-view="">
          <Foot>
            <ActionRow main={send} />
          </Foot>
        </div>
      </section>
    </div>
  );
}

/** A panel whose only foot is in a part that folds, or the same panel without one. While the part is shut, the two are alike. */
function FoldedFoot(props: { foot: boolean }) {
  const pad = theme.space(4);
  const [open, setOpen] = useState(false);
  return (
    <section aria-label={props.foot ? "A foot in a part that folds" : "The same with no foot"} data-folded={props.foot ? "foot" : "none"} data-pane-body="" style={{ ...paneBodyPadding(pad, pad, pad), height: 520, overflowY: "auto", padding: pad, borderRadius: theme.radius.lg, background: theme.color.surface, minWidth: 0, width: "100%", maxWidth: 372 }}>
      <EndsWith end={<PanelGuideLink section="scenes" panel="Scenes" />}>
        <Parts>
          <Together>
            <GoRow onClick={nothing}>Goblin</GoRow>
            <Remove about="the fight" onRemove={nothing}>End fight</Remove>
          </Together>
          <div>
            <Fold title="Results" keep open={open} onToggle={() => setOpen(!open)}>
              <div data-in-fold="">Mara and Bo roll Stealth.</div>
              {props.foot ? (
                <Foot>
                  <ActionRow main={send} />
                </Foot>
              ) : null}
            </Fold>
            <Act>Copy</Act>
            <Act>Share</Act>
          </div>
        </Parts>
      </EndsWith>
    </section>
  );
}

/** The gaps: a panel's page of two sections, with a list and its Add, fields, and a foot that stays in view while enough of the page is left above it. */
function Layout(props: { height: number }) {
  const pad = theme.space(4);
  return (
    <section
      aria-label={`Layout, ${props.height} px high`}
      data-layout={props.height}
      data-pane-body=""
      style={{ ...paneBodyPadding(pad, pad, pad), height: props.height, overflowY: "auto", padding: pad, borderRadius: theme.radius.lg, background: theme.color.surface, minWidth: 0, width: "100%", maxWidth: 372 }}
    >
      <EndsWith end={<PanelGuideLink section="scenes" panel="Scenes" />}>
        <Parts>
          <Part title="New scene" about="Players see nothing until you move them there.">
            <Type label="Name" />
            <ChooseOne
              label="Grid"
              fill
              value="square"
              onChange={nothing}
              choices={[
                { value: "square", label: "Square" },
                { value: "hex", label: "Hex" },
                { value: "none", label: "None" },
              ]}
            />
          </Part>
          <Part title="Notes">
            <Together label="Notes of this scene">
              <GoRow onClick={nothing}>The altar</GoRow>
              <GoRow onClick={nothing}>The bell</GoRow>
              <Line>
                <Add onClick={nothing}>Add a note</Add>
              </Line>
            </Together>
            <Line label="Tools">
              <Act onClick={nothing}>Reorder</Act>
              <Go onClick={nothing}>Journal</Go>
            </Line>
          </Part>
          <Foot line="Mara and Bo roll Stealth.">
            <ActionRow main={send} leave={cancel} />
          </Foot>
        </Parts>
      </EndsWith>
    </section>
  );
}

export function Kinds() {
  useSheet();
  // For the popovers, of which one is open in a room at a time.
  const [scope] = useState(() => new RoomScope());
  const query = new URLSearchParams(location.search);
  const scale = Number(query.get("scale") ?? 1) || 1;
  // On a phone the cards are as wide as a sheet is there, past the page's own padding, so what fits here fits in the app.
  const edge = innerWidth < 500 ? -theme.space(4) / scale : 0;
  return (
    <RoomScopeProvider scope={scope}>
      <div data-kinds="" data-gray={query.get("gray") === "1" ? "" : undefined} style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(4), minWidth: 0, marginInline: edge, ...chromeZoom(scale) }}>
        {KINDS.map((k) => (
          <Kind key={k.name} {...k} />
        ))}
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "start", gap: theme.space(4), minWidth: 0 }}>
          <Rows stand="over" width={340} />
          <Rows stand="over" width={450} />
          <Rows stand="over" width={560} />
          <Rows stand="in" width={340} />
          <Rows stand="in" width={450} />
          <Rows stand="in" width={560} />
          <Layout height={420} />
          <Layout height={240} />
          <ShortPage />
          <FoldedFoot foot />
          <FoldedFoot foot={false} />
        </div>
      </div>
    </RoomScopeProvider>
  );
}
