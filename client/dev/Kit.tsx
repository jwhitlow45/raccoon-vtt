import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Dialog } from "../components/Dialog.tsx";
import { Empty } from "../components/Empty.tsx";
import { FieldRow } from "../components/Field.tsx";
import { Icon, ICON_NAMES } from "../components/Icon.tsx";
import { Act, Acts, Add, ChooseLong, ChooseOne, Go, Leave, Main, Open, Remove, TickBox, TurnOn, TurnOnInBar, Type, TypeAlone, TypeLong } from "../components/kinds/index.ts";
import { Loading, Spinner } from "../components/Loading.tsx";
import { Notice } from "../components/Notice.tsx";
import { Help, Note, Section, SectionLabel } from "../components/Panel.tsx";
import { Row, RowDot, RowList } from "../components/Row.tsx";
import { SettingRow } from "../components/SettingRow.tsx";
import { Sheet } from "../components/Sheet.tsx";
import { PaneHeader, SheetHeader } from "../components/SheetHeader.tsx";
import { Swatches } from "../components/Swatches.tsx";
import { Tag } from "../components/Tag.tsx";
import { PanelHeaderHost, usePanelHeader, type PanelHeader } from "../features/panels.ts";
import { SheetDialog } from "../features/tokens/SheetDialog.tsx";
import { accentFor, accentVars, boardAccentVars } from "../lib/accent.ts";
import { holdScheme, scheme as pageScheme } from "../lib/scheme.ts";
import { MEMBER_COLORS, theme, type Scheme } from "../lib/theme.ts";
import { RoomScope, RoomScopeProvider } from "../state/scope.ts";
import { Kinds } from "./Kinds.tsx";

/**
 * The shared components the controls stand in, such as sections, rows,
 * notices, dialogs and sheets, at `/dev/kit` in development only
 * (docs/design/design-v1-visual.md 5.1, part 1). The design pass is reviewed
 * here before any screen moves onto the kit, and e2e/kit.e2e.ts drives it
 * with real keys.
 *
 * The accent switch at the top recolors the page as a member's color would
 * in a room: the crest yellow, a blue, and the white that tests contrast
 * hardest. It sets the accent's variables on the document, as the room
 * does (pages/RoomChrome.tsx useAccentVars), so dialogs portaled to the
 * body follow it too.
 *
 * The theme switch beside it shows the page in either scheme, for this
 * page only (lib/scheme.ts `holdScheme`), so the device's own Theme is
 * left as it was. The accent follows the scheme, as a room's does.
 *
 * `?accent=blue` or `?accent=white` opens the page in that accent, and
 * `?theme=light` or `?theme=dark` in that scheme. With neither theme, the
 * page opens in the device's own.
 *
 * `?page=kinds` shows the controls by kind instead, each in every state
 * (Kinds.tsx).
 */

const ACCENTS = { yellow: "#f7df00", blue: "#3e8ef7", white: "#e5e5e5" } as const;
type AccentName = keyof typeof ACCENTS;

function initialAccent(): AccentName {
  const asked = new URLSearchParams(location.search).get("accent");
  return asked === "blue" || asked === "white" ? asked : "yellow";
}

function initialScheme(): Scheme {
  const asked = new URLSearchParams(location.search).get("theme");
  return asked === "light" || asked === "dark" ? asked : pageScheme();
}

export default function Kit() {
  const kinds = new URLSearchParams(location.search).get("page") === "kinds";
  const [accent, setAccent] = useState<AccentName>(initialAccent);
  const [scheme, setScheme] = useState<Scheme>(initialScheme);
  // Before the accent's variables below, so the page's palette and its accent change in one paint.
  useLayoutEffect(() => holdScheme(scheme), [scheme]);
  const vars = useMemo(() => ({ ...accentVars(accentFor(ACCENTS[accent], scheme)), ...boardAccentVars(accentFor(ACCENTS[accent], "dark")) }), [accent, scheme]);
  useLayoutEffect(() => {
    const style = document.documentElement.style;
    for (const [name, value] of Object.entries(vars)) style.setProperty(name, value);
    return () => {
      for (const name of Object.keys(vars)) style.removeProperty(name);
    };
  }, [vars]);

  return (
    <main
      style={{
        ...(vars as CSSProperties),
        minHeight: "100dvh",
        background: theme.color.bg,
        color: theme.color.text,
        fontFamily: theme.font.body,
        padding: `calc(${theme.safe.top} + ${theme.space(4)}px) calc(${theme.safe.right} + ${theme.space(4)}px) calc(${theme.safe.bottom} + ${theme.space(8)}px) calc(${theme.safe.left} + ${theme.space(4)}px)`,
      }}
    >
      <div style={{ maxWidth: 1200, margin: "0 auto", display: "grid", gap: theme.space(4) }}>
        <header style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: theme.space(3) }}>
          <h1 style={{ flex: "1 1 200px", margin: 0, fontSize: theme.font.display, fontWeight: theme.weight.bold }}>Kit</h1>
          <ChooseOne<AccentName>
            label="Accent"
            value={accent}
            choices={[
              { value: "yellow", label: "Yellow" },
              { value: "blue", label: "Blue" },
              { value: "white", label: "White" },
            ]}
            onChange={setAccent}
          />
          <ChooseOne<Scheme>
            label="Theme"
            value={scheme}
            choices={[
              { value: "dark", label: "Dark" },
              { value: "light", label: "Light" },
            ]}
            onChange={setScheme}
          />
        </header>
        {kinds ? (
          <Kinds />
        ) : (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 360px), 1fr))", gap: theme.space(4), alignItems: "start" }}>
            <Buttons />
            <IconsAndHeaders />
            <Settings />
            <Choices />
            <Fields />
            <Rows />
            <Tags />
            <Notices />
            <Shells />
            <Folding />
          </div>
        )}
      </div>
    </main>
  );
}

/** One card of the kit, on the panel surface the components usually sit on. */
function Card(props: { title: string; children: ReactNode }) {
  return (
    <section
      aria-label={props.title}
      style={{
        display: "grid",
        gap: theme.space(3),
        minWidth: 0,
        padding: theme.space(4),
        background: theme.color.surface,
        border: `${theme.line.border}px solid ${theme.color.border}`,
        borderRadius: theme.radius.lg,
      }}
    >
      <h2 style={{ margin: 0, fontSize: theme.font.heading, fontWeight: theme.weight.bold }}>{props.title}</h2>
      {props.children}
    </section>
  );
}

function Wrap(props: { children: ReactNode }) {
  return <div style={{ display: "flex", flexWrap: "wrap", gap: theme.space(2), alignItems: "center" }}>{props.children}</div>;
}

function Buttons() {
  const [pressed, setPressed] = useState(true);
  return (
    <Card title="Buttons">
      <Acts>
        <Main>Create room</Main>
        <Act>Open</Act>
        <Leave>Cancel</Leave>
        <Remove about="the room" onRemove={() => {}}>
          Delete
        </Remove>
        <TurnOnInBar once on={pressed} onChange={setPressed}>
          DM only
        </TurnOnInBar>
        <TurnOnInBar once on disabled onChange={() => {}}>
          Snap
        </TurnOnInBar>
      </Acts>
    </Card>
  );
}

function IconsAndHeaders() {
  const [armed, setArmed] = useState<string | null>(null);
  return (
    <Card title="Icons and headers">
      <Wrap>
        {ICON_NAMES.map((name) => (
          <span key={name} title={name}>
            <Icon name={name} />
          </span>
        ))}
      </Wrap>
      <Wrap>
        <span style={{ color: theme.color.textMuted, display: "flex", gap: theme.space(2) }}>
          {ICON_NAMES.map((name) => (
            <Icon key={name} name={name} size="sm" />
          ))}
        </span>
      </Wrap>
      <div style={{ minWidth: 0, border: `${theme.line.border}px solid ${theme.color.border}`, borderRadius: theme.radius.md }}>
        <SheetHeader title="Initiative" onClose={() => {}} />
      </div>
      <div style={{ minWidth: 0, border: `${theme.line.border}px solid ${theme.color.border}`, borderRadius: theme.radius.md }}>
        <SheetHeader
          title="Goblin ambush"
          back={{ label: "Back to Encounters", armed, onBack: () => setArmed((a) => (a ? null : "Discard changes?")), onStay: () => setArmed(null) }}
          onClose={() => {}}
          closeLabel="Close Encounters"
        />
      </div>
      <div style={{ minWidth: 0, border: `${theme.line.border}px solid ${theme.color.border}`, borderRadius: theme.radius.md }}>
        <SheetHeader
          title="A long sheet title that has to give way"
          back={{ label: "Back to Menu", onBack: () => {} }}
          actions={
            <Go>Thorn</Go>
          }
          onClose={() => {}}
        />
      </div>
      <div style={{ minWidth: 0, padding: `0 ${theme.space(2)}px 0 ${theme.space(3)}px`, background: theme.color.overlay, border: `${theme.line.border}px solid ${theme.color.border}`, borderRadius: theme.radius.lg, boxShadow: theme.shadow.pane }}>
        <PaneHeader title="Thorn" onClose={() => {}} />
      </div>
    </Card>
  );
}

function Settings() {
  const [fog, setFog] = useState(true);
  const [grid, setGrid] = useState(false);
  const [size, setSize] = useState("100");
  const [speed, setSpeed] = useState("30");
  return (
    <Card title="Settings">
      <Section label="Scene" divider={false}>
        <TurnOn help="Players see only what you reveal." on={fog} onChange={setFog}>
          Fog
        </TurnOn>
        <TurnOn on={grid} onChange={setGrid}>
          Grid lines
        </TurnOn>
        <TurnOn help="Turned off for this scene." on={false} disabled onChange={() => {}}>
          Party vision
        </TurnOn>
        <TurnOn on disabled onChange={() => {}}>
          Walls and ledges block players' moves
        </TurnOn>
        <TurnOn help="Waiting for the server." on busy busyWords="Turning it off" onChange={() => {}}>
          Turn sound
        </TurnOn>
      </Section>
      <Section label="This device" action={<Act>Reset</Act>}>
        <SettingRow name="Interface size" help="Bigger text and buttons on this device only." wide>
          {(ids) => (
            <ChooseOne
              labelledBy={ids.nameId}
              value={size}
              choices={["85", "100", "115", "130"].map((v) => ({ value: v, label: `${v}%` }))}
              onChange={setSize}
            />
          )}
        </SettingRow>
        <SettingRow name="Walking speed" help="In feet a turn.">
          {(ids) => <TypeAlone number aria-labelledby={ids.nameId} aria-describedby={ids.helpId} value={speed} onChange={(e) => setSpeed(e.target.value)} />}
        </SettingRow>
        <Help>Help explains a setting in one sentence.</Help>
        <Note>A note warns what a change will cost.</Note>
      </Section>
      <Section label={<span style={{ color: theme.color.dangerText }}>Delete this room</span>}>
        <Help>Everything in the room goes for good.</Help>
      </Section>
    </Card>
  );
}

function Choices() {
  const [ability, setAbility] = useState("dex");
  const [kind, setKind] = useState("map");
  const [color, setColor] = useState<string>(MEMBER_COLORS[1]);
  const [secret, setSecret] = useState(false);
  const [players, setPlayers] = useState(true);
  return (
    <Card title="Choices">
      <SectionLabel>One of a few</SectionLabel>
      <ChooseOne
        label="Ability"
        value={ability}
        choices={["str", "dex", "con", "int", "wis", "cha"].map((v) => ({ value: v, label: v.toUpperCase() }))}
        onChange={setAbility}
      />
      <ChooseOne
        label="Scene kind"
        fill
        value={kind}
        choices={[
          { value: "map", label: "Map" },
          { value: "builder", label: "Builder" },
          { value: "uvtt", label: "Import", disabled: true },
        ]}
        onChange={setKind}
      />
      <ChooseOne label="Who can read it" disabled value="dm" choices={[{ value: "dm", label: "DM only" }, { value: "all", label: "Everyone" }]} onChange={() => {}} />
      <SectionLabel>Swatches</SectionLabel>
      <Swatches
        label="Your color"
        value={color}
        options={[
          { color: "#5a4636", name: "Current color" },
          ...MEMBER_COLORS.map((c, i) => (i === 0 ? { color: c, name: "Yellow, used by a DM", badge: "DM" } : i === 2 ? { color: c, name: "Blue, used by Pat", badge: "P" } : c)),
        ]}
        onChange={setColor}
      />
      <Swatches label="Pin color, disabled" disabled value={MEMBER_COLORS[3]} options={MEMBER_COLORS.slice(0, 5)} onChange={() => {}} />
      <SectionLabel>Checkboxes</SectionLabel>
      <TickBox label="Secret block" help="Only the DM sees it." checked={secret} onChange={setSecret} />
      <TickBox label="Players see the DC" checked={players} onChange={setPlayers} />
      <TickBox label="Hidden on some selected tokens" checked={false} indeterminate onChange={() => {}} />
      <TickBox label="Played by Pat" checked disabled onChange={() => {}} />
    </Card>
  );
}

function Fields() {
  const [name, setName] = useState("");
  return (
    <Card title="Fields">
      <Type label="Room name" placeholder="Friday game" value={name} onChange={(e) => setName(e.target.value)} />
      <Type label="Your name" hint="Shown to everyone in the room." defaultValue="Dana" />
      <Type label="Player password" error="That password is not right." defaultValue="hunter2" />
      <Type label="Room ID" disabled defaultValue="K7QH-2MXA" />
      <FieldRow label="HP" htmlFor="kit-hp">
        <TypeAlone id="kit-hp" number defaultValue={12} />
      </FieldRow>
      <FieldRow label="Name on the map" fill htmlFor="kit-label" hint="Up to 40 letters.">
        <TypeAlone id="kit-label" defaultValue="Goblin Boss" />
      </FieldRow>
      <FieldRow label="Size" htmlFor="kit-size">
        <ChooseLong id="kit-size" defaultValue="medium">
          <option value="small">Small</option>
          <option value="medium">Medium</option>
          <option value="large">Large</option>
        </ChooseLong>
      </FieldRow>
      <TypeLong aria-label="Notes" defaultValue="Long texts share the field look." />
    </Card>
  );
}

function Rows() {
  const [scene, setScene] = useState("cave");
  return (
    <Card title="Rows">
      <RowList label="Members">
        <Row leading={<RowDot color={MEMBER_COLORS[1]} />} title="Pat (you)" detail="Player" trailing={<Tag tone="muted">This device</Tag>} />
        <Row leading={<RowDot color={MEMBER_COLORS[0]} />} title="Dana" detail="DM" trailing={<Tag tone="success">Online</Tag>} />
        <Row
          leading={<RowDot color={MEMBER_COLORS[5]} />}
          title="Lee, whose name is long enough to need cutting short"
          detail="Player, last seen yesterday"
          trailing={
            <Open sign="dots" menu="menu" open={false}>
              More for Lee
            </Open>
          }
        />
      </RowList>
      <div style={{ display: "grid", gap: theme.space(2) }}>
        {[
          { id: "cave", name: "The cave", detail: "Map, 30 x 20" },
          { id: "keep", name: "The keep", detail: "Builder, 40 x 40" },
        ].map((s) => (
          <Row key={s.id} title={s.name} detail={s.detail} chosen={scene === s.id} onClick={() => setScene(s.id)} trailing={<Icon name="chevronRight" />} />
        ))}
        <Row leading={<RowDot color={theme.color.hostile} />} title="Goblin Boss" detail="AC 17, HP 21" turn trailing={<Tag tone="turn" dense>LA 3/3</Tag>} card />
        <Row title="Join as a new DM" detail="Every DM seat is taken" disabled onClick={() => {}} />
      </div>
      <MovingRows />
    </Card>
  );
}

/** Rows that move and grow, each with a field of its own, to show a row keeps its focus and what was typed in it. */
function MovingRows() {
  const [ids, setIds] = useState(["a", "b", "c"]);
  const added = useRef(0);
  return (
    <Section label="Rows that move">
      <RowList label="Initiative order">
        {ids.map((id) => (
          <Row key={id} title={`Creature ${id.toUpperCase()}`} trailing={<TypeAlone tight aria-label={`Note for ${id.toUpperCase()}`} />} />
        ))}
      </RowList>
      <Wrap>
        <Act onClick={() => setIds((list) => [list[list.length - 1]!, ...list.slice(0, -1)])}>
          Move the last row to the top
        </Act>
        <Act onClick={() => setIds((list) => [`n${++added.current}`, ...list])}>
          Add a row at the top
        </Act>
      </Wrap>
    </Section>
  );
}

function Tags() {
  return (
    <Card title="Tags">
      <Wrap>
        <Tag tone="success">Healthy</Tag>
        <Tag tone="warning">Bloodied</Tag>
        <Tag tone="danger">Dying</Tag>
        <Tag tone="muted">Under fog</Tag>
        <Tag tone="turn">Players here</Tag>
        <Tag tone="turn" dense>
          LA 2/3
        </Tag>
      </Wrap>
    </Card>
  );
}

function Notices() {
  return (
    <Card title="Notices and empty states">
      <Notice tone="info" role="status">
        Loading the scene…
      </Notice>
      <Notice tone="warning" role="status" float>
        Reconnecting… Your changes are kept and will be sent when the connection is back.
      </Notice>
      <Notice tone="danger" role="status">
        You are offline. Your changes are kept and will be sent when you reconnect.
      </Notice>
      <Notice
        tone="highlight"
        action={
          <Act>Exit preview</Act>
        }
      >
        You are viewing as Pat.
      </Notice>
      <Empty>No fight is running.</Empty>
      <Empty action={<Add>New page</Add>}>The journal is empty. Add a page for notes, handouts or lore.</Empty>
      <Loading text="Loading the monsters…" delay={0} />
      <span style={{ color: theme.color.textMuted, display: "flex", gap: theme.space(2), alignItems: "center", fontSize: theme.font.body14 }}>
        <Spinner /> A spinner alone
      </span>
    </Card>
  );
}

function Shells() {
  const [open, setOpen] = useState<null | "fill" | "sheet" | "wide" | "sheetDialog" | "tabs">(null);
  const [ability, setAbility] = useState("dex");
  const close = () => setOpen(null);
  const footer = (
    <>
      <Leave onClick={close}>Cancel</Leave>
      <Main onClick={close}>Save</Main>
    </>
  );
  return (
    <Card title="Dialogs">
      <Wrap>
        <Act onClick={() => setOpen("fill")}>
          Editor dialog
        </Act>
        <Act onClick={() => setOpen("sheet")}>
          Picker dialog
        </Act>
        <Act onClick={() => setOpen("wide")}>
          Dialog with its own width
        </Act>
        <Act onClick={() => setOpen("sheetDialog")}>
          SheetDialog wrapper
        </Act>
        <Act onClick={() => setOpen("tabs")}>
          Tab order dialog
        </Act>
      </Wrap>
      {open === "tabs" ? (
        // A body that ends in a choice and no footer: the choice is the dialog's last Tab stop, where the focus trap must wrap.
        <Dialog title="Pick an ability" width="sm" phone="sheet" onClose={close}>
          <div style={{ display: "grid", gap: theme.space(3) }}>
            <Help>Tab from the chosen ability goes back to Close.</Help>
            <ChooseOne
              label="Ability for the check"
              value={ability}
              choices={[
                { value: "str", label: "Str" },
                { value: "dex", label: "Dex" },
                { value: "con", label: "Con" },
              ]}
              onChange={setAbility}
            />
          </div>
        </Dialog>
      ) : null}
      {open === "fill" ? (
        <Dialog title="New page" width="md" onClose={close} footer={footer} status="Saved as a draft on this device.">
          <div style={{ display: "grid", gap: theme.space(4) }}>
            <Type label="Title" defaultValue="The old mill" />
            <SettingRow name="Who can read it" wide>
              {(ids) => <ChooseOne labelledBy={ids.nameId} value="dm" choices={[{ value: "dm", label: "DM only" }, { value: "all", label: "Everyone" }]} onChange={() => {}} />}
            </SettingRow>
            <TypeLong aria-label="Text" rows={8} defaultValue="Write the page here." />
          </div>
        </Dialog>
      ) : null}
      {open === "sheet" ? (
        <Dialog title="Request a roll" width="md" phone="sheet" backClose onClose={close} footer={footer}>
          <ChooseOne label="What to roll" value="save" choices={[{ value: "save", label: "Saving throw" }, { value: "check", label: "Ability check" }]} onChange={() => {}} />
        </Dialog>
      ) : null}
      {open === "wide" ? (
        <Dialog title="Export the log" width={600} phone="fill" onClose={close}>
          <Help>A card 600 px wide on a computer, and the whole screen on a phone.</Help>
        </Dialog>
      ) : null}
      {open === "sheetDialog" ? (
        <SheetDialog title="3 tokens" onClose={close} footer={<Leave onClick={close}>Done</Leave>}>
          <TickBox label="Hidden from players" checked={false} indeterminate onChange={() => {}} />
        </SheetDialog>
      ) : null}
    </Card>
  );
}

/**
 * A phone sheet in a box of its own: a panel whose subpages name
 * themselves through usePanelHeader, also when a control outside the sheet
 * opens or closes one, the reserve a dock would take, and a folded part
 * that keeps its inline display under the `hidden` attribute.
 */
function Folding() {
  const [header, setHeader] = useState<PanelHeader | null>(null);
  const [reserve, setReserve] = useState(false);
  const [folded, setFolded] = useState(true);
  const [remote, setRemote] = useState<Remote>({ n: 0, page: null });
  // The page's menu is a popover, of which a room holds one open at a time.
  const [scope] = useState(() => new RoomScope());
  return (
    <Card title="Sheets and folding">
      <TurnOn help="Keeps 56 px above the sheet, as the dock does on a phone." on={reserve} onChange={setReserve}>
        Reserve room for the dock
      </TurnOn>
      <div style={{ position: "relative", height: 420, overflow: "hidden", borderRadius: theme.radius.md, background: theme.color.fog, border: `${theme.line.border}px solid ${theme.color.border}` }}>
        <RoomScopeProvider scope={scope}>
          <Sheet title="Menu" mode="bottom" headerWidth={360} inset={{ top: 0, bottom: 0 }} reserveTop={reserve ? 56 : 0} subpage={header} onClose={() => {}}>
            <PanelHeaderHost onHeader={setHeader}>
              <KitMenu remote={remote} />
            </PanelHeaderHost>
          </Sheet>
        </RoomScopeProvider>
      </div>
      <Wrap>
        <Act onClick={() => setRemote((r) => ({ n: r.n + 1, page: "settings" }))}>
          Open Room settings from outside the sheet
        </Act>
        <Act onClick={() => setRemote((r) => ({ n: r.n + 1, page: null }))}>
          Close the subpage from outside the sheet
        </Act>
      </Wrap>
      <TurnOn on={folded} onChange={setFolded}>
        Fold the token bar
      </TurnOn>
      <Act>Before the folded bar</Act>
      <div hidden={folded} data-kit="folded" role="group" aria-label="Folded token bar" style={{ display: "grid", gap: theme.space(2), padding: theme.space(2), border: `${theme.line.border}px dashed ${theme.color.border}`, borderRadius: theme.radius.md }}>
        <Act>Inside the folded bar</Act>
        <TypeAlone aria-label="Folded HP" defaultValue="7" />
      </div>
      <Act>After the folded bar</Act>
    </Card>
  );
}

type KitPage = null | "members" | "encounter" | "settings" | { notes: 1 | 2 } | { handout: Handout };
type Handout = { id: string; name: string };
/** A subpage opened or closed by a control outside the sheet, as a shortcut or another panel can. `n` counts the presses. */
type Remote = { n: number; page: KitPage };

const ENCOUNTER_NAMES = ["Goblin ambush", "Bandit camp", "Owlbear den"];

/**
 * A panel with subpages of every kind useSubpageFocus meets: plain ones,
 * one that renames itself as its name is typed, can switch to another (it
 * passes an `id`) and has a menu in its header, two rows with one name, and
 * rows marked with an `opener` id that move or go away while their subpage
 * is open.
 */
function KitMenu(props: { remote: Remote }) {
  const [page, setPage] = useState<KitPage>(null);
  const [dirty, setDirty] = useState(false);
  const [asking, setAsking] = useState(false);
  const [encounter, setEncounter] = useState({ n: 0, name: ENCOUNTER_NAMES[0]! });
  const [handouts, setHandouts] = useState<Handout[]>([
    { id: "map", name: "Map of the keep" },
    { id: "letter", name: "Letter" },
  ]);
  const leave = useRef(() => {
    setPage(null);
    setDirty(false);
    setAsking(false);
  });
  const { remote } = props;
  useEffect(() => {
    if (remote.n === 0) return;
    if (remote.page === null) leave.current();
    else setPage(remote.page);
  }, [remote]);
  usePanelHeader(
    page === "members" || page === "settings"
      ? { title: page === "members" ? "Members" : "Room settings", parent: "Menu", onBack: leave.current }
      : page === "encounter"
        ? {
            id: `encounter-${encounter.n}`,
            title: encounter.name || "Untitled encounter",
            parent: "Encounters",
            armed: asking ? "Discard changes?" : null,
            onStay: () => setAsking(false),
            // With unsaved changes the first tap asks, and the second leaves (3.3).
            onBack: () => (dirty && !asking ? setAsking(true) : leave.current()),
            menu: {
              label: "More for this encounter",
              items: [
                { id: "rename", kind: "act", title: "Name it Owlbear den", icon: "edit" },
                { id: "delete", kind: "remove", title: "Delete encounter", about: `encounter-${encounter.n}` },
              ],
              onPick: (id) => (id === "delete" ? leave.current() : setEncounter({ ...encounter, name: "Owlbear den" })),
            },
          }
        : page && "notes" in page
          ? { title: `Notes ${page.notes}`, parent: "Menu", onBack: leave.current }
          : page && "handout" in page
            ? { title: page.handout.name, parent: "Menu", onBack: leave.current }
            : null,
  );
  if (page === "members") {
    return (
      <RowList label="Members">
        <Row leading={<RowDot color={MEMBER_COLORS[1]} />} title="Pat (you)" detail="Player" />
        <Row leading={<RowDot color={MEMBER_COLORS[0]} />} title="Dana" detail="DM" />
      </RowList>
    );
  }
  if (page === "settings") {
    // Longer than the sheet may grow, so the sheet shows its cap.
    return (
      <div>
        {Array.from({ length: 12 }, (_, i) => (
          <TurnOn key={i} on={i % 3 === 0} onChange={() => {}}>
            {`Setting ${i + 1}`}
          </TurnOn>
        ))}
      </div>
    );
  }
  if (page === "encounter") {
    return (
      <div style={{ display: "grid", gap: theme.space(2) }}>
        <Help>Change something, then go back: the back button asks first. The name titles the page as it is typed.</Help>
        <Type label="Encounter name" value={encounter.name} onChange={(e) => setEncounter({ ...encounter, name: e.target.value })} />
        <Wrap>
          <Act
            onClick={() => {
              setDirty(true);
              setAsking(false);
            }}
          >
            Add a goblin
          </Act>
          <Act
            onClick={() => {
              const n = (encounter.n + 1) % ENCOUNTER_NAMES.length;
              setEncounter({ n, name: ENCOUNTER_NAMES[n]! });
              setDirty(false);
              setAsking(false);
            }}
          >
            Next encounter
          </Act>
        </Wrap>
      </div>
    );
  }
  if (page && "notes" in page) return <Help>One of two pages behind rows of the same name.</Help>;
  if (page && "handout" in page) {
    const { handout } = page;
    return (
      <Wrap>
        <Act onClick={() => setHandouts((list) => [handout, ...list.filter((h) => h.id !== handout.id)])}>
          Move this to the top
        </Act>
        <Remove asks="undo" onRemove={() => setHandouts((list) => list.filter((h) => h.id !== handout.id))}>
          Remove this one
        </Remove>
      </Wrap>
    );
  }
  return (
    <div style={{ display: "grid", gap: theme.space(2) }}>
      <Row title="Members" onClick={() => setPage("members")} trailing={<Icon name="chevronRight" />} />
      <Row title="Encounter editor" onClick={() => setPage("encounter")} trailing={<Icon name="chevronRight" />} />
      <Row title="Room settings" onClick={() => setPage("settings")} trailing={<Icon name="chevronRight" />} />
      <Row title="Notes" onClick={() => setPage({ notes: 1 })} trailing={<Icon name="chevronRight" />} />
      <Row title="Notes" onClick={() => setPage({ notes: 2 })} trailing={<Icon name="chevronRight" />} />
      {handouts.map((h) => (
        <Row key={h.id} opener={`handout-${h.id}`} title={h.name} onClick={() => setPage({ handout: h })} trailing={<Icon name="chevronRight" />} />
      ))}
    </div>
  );
}
