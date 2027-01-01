import { useDeferredValue, useMemo, useState, type MouseEvent, type RefObject } from "react";
import type { CustomMonster, ImageRef, StatBlock } from "#shared/model.ts";
import type { SrdMonster } from "#shared/srd/monsters.ts";
import { emptyStatBlock, statBlockFromSrd, statBlockOf } from "#shared/statBlock.ts";
import { usePanelHeader, type PanelClose, type PanelProps } from "../panels.ts";
import { DeletePart } from "../../components/DeletePart.tsx";
import { Empty } from "../../components/Empty.tsx";
import { FieldRow } from "../../components/Field.tsx";
import { aboutOf, Act, ActionRow, Acts, Line, Main, Part, Parts, Step, TickBox, Together, TypeAlone } from "../../components/kinds/index.ts";
import { Loading } from "../../components/Loading.tsx";
import { Help } from "../../components/Panel.tsx";
import { LeaveStep, useLeaveAsk } from "../../components/useLeaveAsk.tsx";
import type { Stops } from "../../lib/drafts.ts";
import { useChangedSince } from "../../lib/sheetSwipe.ts";
import { theme } from "../../lib/theme.ts";
import { useRoomScope } from "../../state/scope.ts";
import { useRoomActions, useRoomUi, useRoomView } from "../../state/view.ts";
import { viewOf } from "../monsters/draft.ts";
import { monsterImage, shippedImage, type MonsterRef } from "../monsters/images.ts";
import { MonsterEditor } from "../monsters/MonsterEditor.tsx";
import { MonsterImageSection } from "../monsters/MonsterImage.tsx";
import { MonsterList, type Listed } from "../monsters/MonsterList.tsx";
import { SrdCredit, StatBlockView, useSrdMonsters } from "../monsters/StatBlockView.tsx";
import { howStarted } from "../placing/start.ts";
import { lairHelp } from "./factory.ts";
import { useMonsterFilters } from "./filterState.ts";
import { seatStops } from "./formStops.ts";
import { MonsterFilterBar } from "./MonsterFilters.tsx";
import { monsterMatcher } from "./monsterSearch.ts";
import { startPlacing } from "./placement.ts";
import { NumberField } from "./ui.tsx";
import { SrdLoadFailed } from "../monsters/SrdLoadFailed.tsx";
import { monsterPageKey, useRouteRequest } from "../search/route.ts";

/**
 * The DM's monster browser (features section 15): the room's own monsters,
 * entered from books the group owns, and the 330 SRD 5.2.1 stat blocks.
 * Search and filter both, read one, drop one or several on the map with
 * average HP or a typed number, and create, paste, edit or delete the
 * room's own. The SRD blocks are about half a megabyte, so they load only
 * when this panel first opens, in their own chunk, and the room's own show
 * while they load.
 */

/** `opener` is where focus goes back to for an editor that a menu's pick opened. */
type Editing = { monster: CustomMonster | null; initial: StatBlock; paste: boolean; opener?: RefObject<HTMLElement | null> };

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);

export default function MonstersPanel(props: PanelProps) {
  const { monsters, failed } = useSrdMonsters();
  const [query, setQuery] = useState("");
  const deferred = useDeferredValue(query);
  const { filters, setFilters } = useMonsterFilters();
  const deferredFilters = useDeferredValue(filters);
  const [chosen, setChosen] = useState<string | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  // The room search's route to a monster (features/search/route.ts) opens its card, its key the card's own subpage id.
  useRouteRequest("monsters", (request) => {
    const key = monsterPageKey(request.page);
    if (key !== null) setChosen(key);
  });
  const roomMonsters = useRoomView((s) => s.view?.monsters);
  const srdImages = useRoomView((s) => s.view?.srdImages);

  const own = useMemo(
    () => Object.values(roomMonsters ?? {}).sort(byName).map((m): Listed => ({ key: `room:${m.id}`, source: "room", monster: m, view: viewOf(m) })),
    [roomMonsters],
  );
  const srd = useMemo(() => (monsters ?? []).map((m): Listed => ({ key: `srd:${m.srdId}`, source: "srd", srd: m, view: m })), [monsters]);
  const matches = useMemo(() => monsterMatcher(deferred, deferredFilters), [deferred, deferredFilters]);
  const ownResults = useMemo(() => own.filter((m) => matches(m.view)), [own, matches]);
  const srdResults = useMemo(() => srd.filter((m) => matches(m.view)), [srd, matches]);
  // Found again on every render, so an edit shows at once and a monster deleted from another device closes its page.
  const detail = chosen === null ? undefined : (own.find((m) => m.key === chosen) ?? srd.find((m) => m.key === chosen));

  const editor = editing ? (
    <MonsterEditor
      monster={editing.monster}
      initial={editing.initial}
      paste={editing.paste}
      opener={editing.opener}
      onClose={() => setEditing(null)}
      onSaved={(id) => {
        setEditing(null);
        setChosen(`room:${id}`);
      }}
    />
  ) : null;

  if (detail) {
    return (
      <>
        <MonsterDetail
          listed={detail}
          onBack={() => setChosen(null)}
          close={props.close}
          onEdit={(monster) => setEditing({ monster, initial: statBlockOf(monster), paste: false })}
          onCopy={(m, opener) => {
            // The copy starts with the image the SRD monster's tokens get: the DM's choice, else its shipped icon.
            const image = monsterImage({ srdImages }, { srdId: m.srdId });
            setEditing({ monster: null, initial: { ...statBlockFromSrd(m), ...(image ? { defaultImage: image } : {}) }, paste: false, opener });
          }}
          onDeleted={() => setChosen(null)}
        />
        {editor}
      </>
    );
  }

  return (
    <div style={{ fontSize: theme.font.body14 }}>
      <Parts>
        <Together>
          <MonsterFilterBar filters={filters} onChange={setFilters} count={monsters ? ownResults.length + srdResults.length : null}>
            <TypeAlone
              type="search"
              aria-label="Search monsters"
              placeholder="Search: goblin, cr 1-5"
              value={query}
              enterKeyHint="search"
              onChange={(e) => setQuery(e.target.value)}
            />
          </MonsterFilterBar>
          {/* Saving a new monster opens it, so Back from there finds the button that started it by its id (features/panels.ts useSubpageFocus). */}
          <Acts>
            <Act onClick={() => setEditing({ monster: null, initial: emptyStatBlock(), paste: true })} data-opener="monster-paste">
              Paste a stat block…
            </Act>
            <Act onClick={() => setEditing({ monster: null, initial: emptyStatBlock(), paste: false })} data-opener="monster-new">
              New monster…
            </Act>
          </Acts>
        </Together>
        <Part
          title={own.length === 0 ? "This room's monsters" : ownResults.length === own.length ? `This room's monsters (${own.length})` : `This room's monsters (${ownResults.length} of ${own.length})`}
        >
          {own.length > 0 ? (
            <MonsterList items={ownResults} onPick={setChosen} subpages />
          ) : (
            <Empty>Monsters from books the group owns go here, kept in this room and its backups only. Paste one or start a new one.</Empty>
          )}
        </Part>
        <Part title={monsters ? (srdResults.length === srd.length ? `SRD 5.2.1 (${srd.length})` : `SRD 5.2.1 (${srdResults.length} of ${srd.length})`) : "SRD 5.2.1"}>
          {failed ? (
            <SrdLoadFailed what="The monster list" reopen={{ panel: "monsters" }} />
          ) : null}
          {!monsters && !failed ? <Loading text="Loading the monsters…" /> : null}
          <MonsterList items={srdResults} onPick={setChosen} subpages />
          <SrdCredit />
        </Part>
      </Parts>
      {editor}
    </div>
  );
}

/** The box of its placing card. The dice are not in it: the app rolls no HP, and there they read as if clearing the box would (D-261226-681). */
export function averageHpLabel(hp: Listed["view"]["hp"]): string {
  return `Average HP (${hp.average})`;
}

/** The line under HP for each, with the block's dice where it has them. It says what Place waits for, and stays once a number is typed, or Place would move under the press that leaves the field. */
export function typedHpHelp(hp: Listed["view"]["hp"]): string {
  return hp.formula ? `Roll ${hp.formula.replace(/-/g, "−")} at the table and type the total.` : "Type the HP to start with.";
}

/** Why Place is off while the box is clear and no number is typed. */
export const HP_MISSING = "Type the HP for each first.";

const monsterStops =
  (listed: Listed): Stops =>
  (s) =>
    seatStops(s) ?? (listed.source === "room" && s.view && !s.view.monsters[listed.monster.id] ? "The monster was deleted." : null);

/**
 * One monster's page. The stat block is what a fight needs it for, many
 * times over, so only what places the monster stands above it, and its image
 * and the copy, set once in prep, wait behind a line and the header's dots.
 */
function MonsterDetail(props: {
  listed: Listed;
  onBack(): void;
  close: PanelClose;
  onEdit(monster: CustomMonster): void;
  onCopy(monster: SrdMonster, opener: RefObject<HTMLElement | null>): void;
  onDeleted(): void;
}) {
  const { listed } = props;
  const m = listed.view;
  const ui = useRoomUi();
  const scope = useRoomScope();
  const actions = useRoomActions();
  const [savedCount, setCount] = useState(1);
  /** As typed, for the same reason as the HP below. A tap on an iPhone leaves the field its focus, so the number there is the one Place must take. */
  const [pendingCount, setPendingCount] = useState<number | null>();
  const count = pendingCount ?? savedCount;
  const [savedHp, setSavedHp] = useState<number | null>(null);
  /** The number standing in the field and not yet taken. Place counts it as it is typed: a DM who sees the number there and Place still off would look for what else is missing. */
  const [pendingHp, setPendingHp] = useState<number | null>();
  const typedHp = pendingHp ?? savedHp;
  const [useTyped, setUseTyped] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [inLair, setInLair] = useState(false);
  // Only Place sends the choices, so a sheet's swipe springs back once any changed (docs/design/design-v1-sheet-swipe.md 4.5), and every other way out asks.
  const choices = { count, typedHp, useTyped, hidden, inLair };
  const { changed, restart } = useChangedSince(choices);
  const leaving = useLeaveAsk({ unsaved: changed, about: aboutOf(listed.key, choices), leave: props.onBack, of: `your choices for placing ${m.name}`, stops: monsterStops(listed) });
  // Null for a block with no lair, which offers no box (factory.ts lairHelp).
  const lair = lairHelp(m);
  const srdImage = useRoomView((s) => (listed.source === "srd" ? s.view?.srdImages?.[listed.srd.srdId]?.image : undefined));
  const image = listed.source === "room" ? listed.monster.defaultImage : srdImage;
  const target = useMemo<MonsterRef>(() => (listed.source === "room" ? { monsterId: listed.monster.id } : { srdId: listed.srd.srdId }), [listed]);
  const fallback = useMemo(() => shippedImage(target), [target]);
  const setImage = (next: ImageRef | null) => {
    if ("srdId" in target) actions.dispatch({ t: "monster.setSrdImage", srdId: target.srdId, image: next });
    else actions.dispatch({ t: "monster.update", monsterId: target.monsterId, patch: { defaultImage: next } });
  };

  usePanelHeader({
    title: m.name,
    parent: "Monsters",
    id: listed.key,
    onBack: props.onBack,
    menu: listed.source === "srd" ? { label: "More for this monster", items: [{ id: "copy", kind: "act", icon: "duplicate", title: "Copy to this room's monsters and edit…" }], onPick: (_id, _by, dots) => props.onCopy(listed.srd, dots) } : null,
  });

  const noHp = useTyped && typedHp === null ? HP_MISSING : undefined;
  const place = (e: MouseEvent) => {
    const source = listed.source === "room" ? { monsterId: listed.monster.id } : {};
    startPlacing(scope, ui, { kind: "monster", monster: m, ...source, count, hp: useTyped ? typedHp : null, hidden, inLair: lair !== null && inLair }, howStarted(e));
    // The page stays in a side panel with its choices, which went with this press and hold nothing any more.
    restart();
    leaving.sent();
    props.close({ placing: true });
  };

  return (
    <div style={{ fontSize: theme.font.body14 }}>
      <Parts>
        <Together>
          <LeaveStep leave={leaving} />
          <div
            style={{
              display: "grid",
              gap: theme.space(1),
              padding: theme.space(3),
              borderRadius: theme.radius.md,
              background: theme.color.surfaceRaised,
              border: `${theme.line.border}px solid ${theme.color.border}`,
            }}
          >
            <FieldRow label="How many" fixed>
              <Step label="How many" value={savedCount} min={1} max={20} onChange={setCount} onPending={setPendingCount} />
            </FieldRow>
            <TickBox checked={!useTyped} onChange={(avg) => setUseTyped(!avg)} label={averageHpLabel(m.hp)} />
            {useTyped ? (
              <FieldRow label="HP for each" hint={typedHpHelp(m.hp)}>
                <NumberField label="HP for each" value={savedHp ?? undefined} min={1} max={100_000} placeholder={String(m.hp.average)} onCommit={setSavedHp} onPending={setPendingHp} />
              </FieldRow>
            ) : null}
            <TickBox checked={hidden} onChange={setHidden} label="Hidden from players" />
            {lair !== null ? <TickBox checked={inLair} onChange={setInLair} label="In its lair" help={lair} /> : null}
            <ActionRow
              main={
                // Off with a reason rather than dead, so a keyboard reaches it and hears what it waits for.
                <Main search="monsters.card.place" onClick={place} why={noHp} title={noHp}>
                  {count === 1 ? "Place on the map" : `Place ${count} on the map`}
                </Main>
              }
            />
          </div>
          <MonsterImageSection target={target} name={m.name} image={image} fallback={fallback} onChange={setImage} />
        </Together>
        <Together>
          {listed.source === "room" ? (
            <>
              <Line>
                <Act icon="edit" onClick={() => props.onEdit(listed.monster)}>
                  Edit
                </Act>
              </Line>
              <Help>This room's own monster. Players never see its stat block, only the tokens made from it.</Help>
            </>
          ) : null}
          <StatBlockView view={m} source={listed.source} />
        </Together>
        {listed.source === "room" ? (
          <DeletePart
            key={listed.monster.id}
            about={listed.monster.id}
            lost="Tokens made from it stay on the map."
            ask={`Delete ${m.name}?`}
            deed="Delete monster"
            onRemove={() => {
              if (actions.dispatch({ t: "monster.delete", monsterId: listed.monster.id }) !== null) props.onDeleted();
            }}
          >
            Delete monster
          </DeletePart>
        ) : null}
      </Parts>
    </div>
  );
}
