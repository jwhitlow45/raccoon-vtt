import { useEffect, useId, useLayoutEffect, useMemo, useReducer, useRef, useState, type MouseEvent, type RefObject } from "react";
import { useStore } from "zustand";
import { useShallow } from "zustand/react/shallow";
import { clockNow } from "#shared/calendar.ts";
import type { Character, CreatureSize, Member } from "#shared/model.ts";
import { partysCharacter } from "#shared/players.ts";
import type { ClientOp } from "#shared/protocol.ts";
import { usePanelHeader, type PanelClose, type PanelProps } from "../panels.ts";
import { Empty } from "../../components/Empty.tsx";
import { NumberField, Select } from "../../components/DraftField.tsx";
import { ErrorText, FieldRow } from "../../components/Field.tsx";
import { aboutOf, Act, ActionRow, Acts, GoRow, Leave, Line, Main, Open, TickBox, TypeAlone } from "../../components/kinds/index.ts";
import { Help, Section } from "../../components/Panel.tsx";
import { Row, RowList } from "../../components/Row.tsx";
import { useAnswersOnceRead } from "../../components/useAnswers.ts";
import { SHOWS_ATTR } from "../../lib/doubleTap.ts";
import { handFocusNow, pressedControl } from "../../lib/handFocus.ts";
import { useReturnOnClose } from "../../lib/opener.ts";
import { useLeaveFirst, useUnsavedSince } from "../../lib/sheetSwipe.ts";
import { theme } from "../../lib/theme.ts";
import { hpDisplay, hpText, initials } from "../../lib/tokenView.ts";
import { useRoomScope, useScoped } from "../../state/scope.ts";
import { dispatchGesture } from "../../state/actions.ts";
import { randomTag } from "../../state/ids.ts";
import type { OpAnswer } from "../../state/types.ts";
import { useRoomActions, useRoomStore, useRoomUi, useRoomView } from "../../state/view.ts";
import { ImageField, type ImageRef } from "../images/ImageField.tsx";
import { ImagePreview } from "../images/IconDisk.tsx";
import { hiddenModules } from "../modules/gate.ts";
import { useFeaturesHere } from "../modules/Gate.tsx";
import { partyRestOps } from "../clock/ties.ts";
import { partyRestNotes } from "../clock/words.ts";
import { partyBarCharacters } from "../party/party.ts";
import { partyRestBackText } from "../resources/logic.ts";
import { ownsCharacter } from "./access.ts";
import { CharacterPage, SIZE_OPTIONS } from "./CharacterCard.tsx";
import { characterPageSlot, DISCARD, formFields, openForm, pageBackTo, patchForm, shownPage, staleList, useKeepDraft, useKeptDraft, useLeaveForm, usePendingNumbers, type LeaveFor } from "./characterPage.ts";
import { CharacterBlocksPage } from "./CompanionBlocks.tsx";
import { CompanionForm } from "./CompanionsSection.tsx";
import { CREATURE_HEADING } from "./CreatureHeader.tsx";
import { EffectIcon } from "./EffectIcon.tsx";
import { newCharacter, sizeFootprint } from "./factory.ts";
import { howStarted } from "../placing/start.ts";
import { startPlacing } from "./placement.ts";
import { dmOwners, offersParty } from "./panelDraws.ts";
import { restedText, restsHere } from "./partyRestNews.ts";
import { newCharacterState, placementScene } from "./playerCharacters.ts";
import { LeaveRow } from "./LeaveRow.tsx";
import { ownSpotRefusal } from "./ownSpot.ts";
import { notPlacedWords, placeMine } from "./placeMine.ts";

/**
 * Player characters (features section 15). The DM creates them, picks who
 * plays each one, edits every character and places their tokens. A player
 * sees and edits their own, and the rest of the party as the projection
 * shows them: name, conditions and the HP the DM allows. When the room
 * lets players create characters, a player also makes their own (theirs
 * alone, a few at most) and puts their tokens on the players' scene. A
 * player deletes a character they play alone, whoever made it.
 *
 * A character's row opens its page (docs/design/design-v1-look-pass.md 3.1), the
 * panel's subpage, named by the character with "Back to Characters" in the
 * sheet's or side panel's header (usePanelHeader). Which page is open lives
 * in the Room's scope (characterPage.ts), so a companion's link in the
 * token panel can open its character's page here.
 */
export default function CharactersPanel(props: PanelProps) {
  const you = useRoomView((s) => s.you);
  const view = useRoomView((s) => s.view);
  const characters = useRoomView((s) => s.view?.characters);
  const pageStore = useScoped(characterPageSlot);
  const picked = useStore(pageStore, (s) => s.characterId);
  const opened = useStore(pageStore, (s) => s.opened);
  /*
   * The form in the panel's place lives in the slot beside the page, so the
   * remount a crossing of 900 px makes keeps it: New character, the
   * character whose "Add a companion" form shows, or the character whose
   * stat blocks page shows (docs/design/design-v1-companion-stat-blocks.md 6.4).
   */
  const shownForm = useStore(pageStore, useShallow(formFields));
  const formId = shownForm?.id ?? "";
  const closeForm = () => patchForm(pageStore, formId, () => null);
  const creating = shownForm?.kind === "new";
  const addingFor = shownForm?.kind === "companion" ? shownForm.characterId : null;
  const blocksFor = shownForm?.kind === "blocks" ? shownForm.characterId : null;
  const since = shownForm?.opened ?? 0;
  const dm = you?.role === "dm";

  const list = useMemo(
    () => Object.values(characters ?? {}).filter((c): c is Character => !!c).sort((a, b) => a.name.localeCompare(b.name)),
    [characters],
  );
  const mine = list.filter((c) => dm || ownsCharacter(you?.memberId, c));
  const others = dm ? [] : list.filter((c) => !ownsCharacter(you?.memberId, c));
  const openId = shownPage(picked, mine, dm);
  const page = openId !== null ? mine.find((c) => c.id === openId) : undefined;
  const openPage = (characterId: string | null) => pageStore.setState({ characterId });
  // Each form takes the page's place, and a condition half made on the page would go with it.
  const leaveFirst = useLeaveFirst();
  // A page a player landed on stays theirs to leave by Back, even once a second character arrives.
  useEffect(() => {
    if (picked === undefined && openId !== null) pageStore.setState({ characterId: openId });
  }, [picked, openId, pageStore]);

  const own = !dm && view && you ? newCharacterState(view, you.memberId) : null;

  const root = useRef<HTMLDivElement>(null);
  const remove = useDeleteHandOff(root, mine, (characterId) => {
    // A page whose character went shows the list from now on, so the id never comes back to a later page.
    if (pageStore.getState().characterId === characterId) openPage(null);
  });

  /*
   * New character, Add a companion and a character's stat blocks are
   * subpages too, each naming itself in the header (docs/design/design-v1-look-pass.md
   * 3.1). They name the control that opened them in their `backTo`, so
   * leaving one hands focus back to it on the page it returns to.
   */
  const companionOf = addingFor !== null ? characters?.[addingFor] : undefined;
  const blocksOf = blocksFor !== null ? characters?.[blocksFor] : undefined;
  const form = companionOf !== undefined || blocksOf !== undefined || creating;
  // A page opened from outside the panel takes the stat blocks page's place at once, an open made while the panel was away included: it holds nothing typed. The forms leave through their own question (useLeaveForm).
  useEffect(() => {
    pageStore.setState((s) => (staleList(s) ? { form: null } : {}));
  }, [opened, shownForm, pageStore]);
  usePanelHeader(
    page && !form
      ? {
          title: page.name,
          parent: "Characters",
          id: `character:${page.id}`,
          backTo: pageBackTo(page.id, mine),
          onBack: () => openPage(null),
        }
      : null,
  );

  if (companionOf) {
    // Back where it came from, its character's page, which a page opened from outside may have taken the slot from while the form stayed.
    const done = (to: LeaveFor) => {
      closeForm();
      if (to === "back") openPage(companionOf.id);
    };
    return <CompanionForm key={formId} formId={formId} since={since} character={companionOf} shown={props.shown} close={props.close} opened={opened} onDone={done} />;
  }
  if (blocksOf) return <CharacterBlocksPage character={blocksOf} onBack={closeForm} />;
  if (creating) {
    return (
      <NewCharacter
        key={formId}
        formId={formId}
        since={since}
        close={props.close}
        {...(!dm && you ? { owner: you.memberId } : {})}
        opened={opened}
        onDone={(id, to) => {
          closeForm();
          if (id || to === "back") openPage(id);
        }}
      />
    );
  }

  if (page) {
    return (
      <div ref={root}>
        <CharacterPage character={page} close={props.close} onAddCompanion={() => leaveFirst(() => openForm(pageStore, { kind: "companion", characterId: page.id }))} onBlocks={() => leaveFirst(() => openForm(pageStore, { kind: "blocks", characterId: page.id }))} onDelete={() => remove(page.id)} />
      </div>
    );
  }

  return (
    <div ref={root} style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(2), fontSize: theme.font.body14 }}>
      {dm || own?.allowed ? (
        <Acts>
          <Act onClick={() => openForm(pageStore, { kind: "new" })} data-opener="new-character">
            New character…
          </Act>
        </Acts>
      ) : null}
      {own && !own.allowed && own.reason === "full" ? <Help>You have as many characters as a player can make. Ask the DM for another.</Help> : null}
      {mine.length === 0 ? (
        // Focusable from script alone: where focus goes when the last character is deleted and there is no New character (characterPage.ts pageBackTo).
        <div data-opener="characters-empty" tabIndex={-1}>
          <Empty>
            {dm
              ? "The party's characters go here. Make one with New character…, and pick who plays it."
              : own?.allowed
                ? "Make your character, or wait for the DM to give you one."
                : "Ask the DM for a character."}
          </Empty>
        </div>
      ) : null}
      {mine.map((c) => (
        <CharacterRow key={c.id} character={c} onOpen={() => openPage(c.id)} />
      ))}
      {/* A long rest comes once a day and the list is read every time, so the rest waits below it (docs/design/design-v1-layout-hierarchy.md M8). */}
      {dm && list.length > 0 ? <PartyLongRest /> : null}
      {others.length > 0 ? (
        <Section label="The party">
          <RowList>
            {others.map((c) => (
              <PartyRow key={c.id} character={c} />
            ))}
          </RowList>
        </Section>
      ) : null}
    </div>
  );
}

/** A delete under way, for the focus hand-off once it settles (useDeleteHandOff). */
type Leaving = {
  characterId: string;
  /** What had focus at the press, or null when nothing did and so nothing can be lost. */
  pressed: ReturnType<typeof pressedControl>;
  /** The server's answer, once it came. */
  answer: OpAnswer | null;
};

/**
 * Sends a character's delete, which waits for the server, and looks after
 * focus once it settles, however long an offline delete waits.
 *
 * Taken, the character's page goes with it, and Back's focus goes to the
 * next character's row, else the one before, else New character: the
 * page's header names them (characterPage.ts pageBackTo), since its own row
 * is gone. A delete this device predicts goes at once, and a refusal brings
 * the character and its page back, with focus on its heading as any page
 * that opens.
 *
 * Refused while the page stays, as when the DM shared the character
 * meanwhile, the refusal can take Delete away, and focus goes to the page's
 * heading. It moves only when focus fell to the page, never from where the
 * person put it meanwhile (lib/handFocus.ts handFocusNow).
 */
function useDeleteHandOff(root: RefObject<HTMLDivElement | null>, mine: readonly Character[], onTaken: (characterId: string) => void): (characterId: string) => number | null {
  const actions = useRoomActions();
  const leaving = useRef<Leaving | null>(null);
  const [, settled] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    const l = leaving.current;
    if (!l?.answer) return;
    leaving.current = null;
    const gone = !mine.some((c) => c.id === l.characterId);
    // An unknown answer, settled by a reconnect's snapshot, is read from what the view now holds. A refusal of a predicted delete brings the page back.
    if (l.answer === "taken" || (l.answer === "unknown" && gone)) onTaken(l.characterId);
    else if (!gone) handFocusNow(root.current, l.pressed, [CREATURE_HEADING, `[data-opener="character:${l.characterId}"]`]);
  });
  return (characterId) => {
    const l: Leaving = { characterId, pressed: pressedControl(), answer: null };
    const n = actions.dispatch(
      { t: "character.delete", characterId },
      {
        onAnswer: (answer) => {
          l.answer = answer;
          settled();
        },
      },
    );
    if (n !== null) leaving.current = l;
    return n;
  };
}

/**
 * The DM's long rest for the whole party at once (features section 15): one
 * rest per character, sent as one gesture so one undo takes them all back.
 * A character at 0 HP cannot start a rest (shared/rules/rest.ts) and is
 * left as it is.
 *
 * The party is who the party bar lists. A character the DM keeps out of it,
 * such as a villain, keeps its wounds, and no player's Log says it rested.
 *
 * While the room has a clock, the rest moves it on 8 hours first, unless the
 * DM unticks that, so each character's stamp marks the rest's end
 * (docs/design/design-v1-calendar.md 4.5). The advance is the gesture's first op
 * and there is no op of its own for the party. The card also says when each
 * character last finished a Long Rest and the earliest next start the rules
 * give, as a note and never a block.
 *
 * Another member may change who rests while the card is open. Where the card
 * says so, as with "3 characters" for 2, Finish waits until that could be
 * read. Where it counts as many as before, as when one goes down as another
 * is healed, the card closes, since nobody could tell. A note about the clock
 * that came or went at the same moment tells nothing of who rests.
 */
export function PartyLongRest() {
  const actions = useRoomActions();
  const ui = useRoomUi();
  const store = useRoomStore();
  /** Who would rest and how many, as last drawn, or null while the card is shut. */
  const [asked, setAsked] = useState<{ who: string; count: number } | null>(null);
  const asking = asked !== null;
  // However the card closes, focus in it goes back to its button, or to the panel's title while nobody can rest. It reads what opened the card, so it runs before Finish takes the focus.
  const card = useRef<HTMLDivElement>(null);
  useReturnOnClose(card, asking);
  // The press takes its own button away, so focus goes to the card's Finish, as the room search's case has it (docs/design/design-v1-qol.md 8), never to the page.
  const finish = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (asking) finish.current?.focus();
  }, [asking]);
  const clock = useRoomView((s) => s.view?.clock);
  const encounter = useRoomView((s) => s.view?.encounter);
  const [moves, setMoves] = useState(true);
  const moveClock = clock != null && moves;
  const view = useRoomView((s) => s.view);
  const party = view ? partyBarCharacters(view) : [];
  const resting = party.filter((c) => c.actor.life === "alive" && c.actor.hp.cur >= 1);
  const left = party.length - resting.length;
  const who = aboutOf(resting.map((c) => c.id).sort());
  const outsiders = Object.values(view?.characters ?? {}).filter((c) => c !== undefined).length > party.length;
  const offId = useId();
  const off =
    party.length === 0
      ? "No one is in the party yet. Characters players play, and ones you put in the party, rest here."
      : resting.length === 0
        ? "Everyone in the party is at 0 HP. A rest needs at least 1 Hit Point."
        : null;
  const here = useFeaturesHere();
  const back = partyRestBackText(resting, hiddenModules(here.role ?? "dm", here.choices));
  const notes = clock
    ? partyRestNotes(
        party.map((c) => ({ id: c.id, name: c.name, stamp: c.longRest })),
        { clockId: clock.id, now: clockNow(clock, encounter), calendar: clock.calendar, movesClock: moveClock },
      )
    : [];
  const rests = `${resting.length === 1 ? "1 character gets all HP back and loses" : `${resting.length} characters get all HP back and lose`} Temporary HP and one Exhaustion level.${back ? ` ${back}` : ""}${left > 0 ? ` ${left === 1 ? "1 character at 0 HP stays" : `${left} characters at 0 HP stay`} as they are.` : ""}${outsiders ? " Characters outside the party don't rest." : ""}`;
  const answers = useAnswersOnceRead(aboutOf(asking, who, rests, notes.map(({ note }) => note), clock?.id));
  const close = () => {
    setAsked(null);
    setMoves(true);
  };
  // Another DM can leave no one to rest while the card is open, and its Finish would then only move the clock.
  // The card closes for good, so it neither opens by itself nor keeps its clock choice once someone can rest again.
  if (asked !== null && (off !== null || (asked.who !== who && asked.count === resting.length))) close();
  else if (asked !== null && asked.who !== who) setAsked({ who, count: resting.length });
  if (!asking) {
    return (
      <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(1) }}>
        <Line>
          <Open open={false} search="characters.party-long-rest" disabled={off !== null} aria-describedby={off !== null ? offId : undefined} onClick={() => setAsked({ who, count: resting.length })}>
            Long Rest for the party
          </Open>
        </Line>
        {off !== null ? <Help id={offId}>{off}</Help> : null}
      </div>
    );
  }
  return (
    <div
      // Never the button's own line drawn anew, or it would not leave the page as it closes (useReturnOnClose).
      key="card"
      ref={card}
      // The card stands in the button's place with the focus on Finish, which the second half of a double press must not take.
      {...{ [SHOWS_ATTR]: "party-rest" }}
      style={{
        display: "grid",
        gap: theme.space(2),
        padding: theme.space(3),
        border: `${theme.line.border}px solid ${theme.color.border}`,
        borderRadius: theme.radius.md,
        background: theme.color.surfaceRaised,
      }}
    >
      <Help>{rests}</Help>
      {clock ? <TickBox label="Move the clock on 8 hours" checked={moves} onChange={setMoves} /> : null}
      {/* Keyed by the first character of each group: two of one name who rested apart read alike (CALB-O-11). */}
      {notes.map(({ id, note }) => (
        <Help key={id}>{note}</Help>
      ))}
      <ActionRow
        main={
          <Main
            ref={finish}
            onClick={(e) => {
              if (!answers(e.timeStamp)) return;
              const ops = partyRestOps(resting.map((c) => c.id), moveClock, randomTag());
              const heard: { op: ClientOp; answer: OpAnswer }[] = [];
              const own = restsHere(store, resting.map((c) => c.id));
              dispatchGesture(actions, ops, {
                onAnswer(op, answer) {
                  heard.push({ op, answer });
                  if (op.t === "actor.rest" && "characterId" in op.target) own.answered(op.target.characterId, answer);
                  const said = heard.length === ops.length ? partyRestText(heard, resting) : null;
                  if (said) ui.notify(said, "info");
                },
              });
              close();
            }}
          >
            Finish the Long Rest
          </Main>
        }
        leave={<Leave onClick={close}>Cancel</Leave>}
      />
    </div>
  );
}

/**
 * What the party's Long Rest came to, said over the page as one creature's
 * is (restCard.ts), since the card closes at the press and the list shows
 * only new HP. Null where the server refused all of it, which the store
 * has said.
 */
export function partyRestText(answers: readonly { op: ClientOp; answer: OpAnswer }[], resting: readonly Pick<Character, "id" | "name">[]): string | null {
  const ended = (how: OpAnswer) => answers.filter((a) => a.answer === how);
  if (ended("unknown").length > 0) return "The connection dropped before the server answered, so the party's Long Rest may not have finished. Check their HP.";
  const taken = ended("taken").map(({ op }) => op);
  const rested = resting.filter((c) => taken.some((op) => op.t === "actor.rest" && "characterId" in op.target && op.target.characterId === c.id));
  if (rested.length === 0) return null;
  return `${restedText(rested.map((c) => c.name))}${taken.some((op) => op.t === "clock.advance") ? " The clock moved on 8 hours." : ""}`;
}

/** A character's disk in the panel: its portrait, or its initials as the board and the tracker draw them (lib/tokenView.ts). */
export function Portrait(props: { character: Pick<Character, "name" | "defaultImage">; size: number }) {
  const { character, size } = props;
  return <ImagePreview image={character.defaultImage} shape="circle" aspect={1} width={size} ring={theme.color.ally} initials={initials(character.name)} />;
}

/** A character's row, which opens the character's page. */
function CharacterRow(props: { character: Character; onOpen(): void }) {
  const { character } = props;
  const members = useRoomView((s) => s.view?.members);
  const role = useRoomView((s) => s.you?.role);
  const hp = hpDisplay({ actor: character.actor, hpVisibility: undefined, fullAccess: true });
  // Its page's own rule, so the two agree on a character only a DM owns, which nobody plays.
  const unplayed = offersParty(members, character);
  const players = (character.ownerIds ?? []).flatMap((id) => (members?.[id]?.kind === "player" ? [members[id].name] : [])).join(", ");
  const dms = dmOwners(members, character).map((m) => `${m.name} (DM)`);
  // Only a DM is told that no player plays a character, whose it is then, and whether it is in the party without one, as a DM's own always is.
  const plays = !unplayed ? `played by ${players}` : role !== "dm" ? null : [dms.length > 0 ? `owned by ${dms.join(", ")}` : "no player yet", ...(partysCharacter({ members: members ?? {} }, character) ? ["in the party"] : [])].join(" · ");
  return (
    <GoRow onClick={props.onOpen} opener={`character:${character.id}`} leading={<Portrait character={character} size={32} />} detail={[hpText(hp) ? `HP ${hpText(hp)}` : null, plays].filter(Boolean).join(" · ")}>
      {character.name}
    </GoRow>
  );
}

/** Another player's character, as far as this player's projection shows it. */
function PartyRow(props: { character: Character }) {
  const { character } = props;
  const hp = hpDisplay({ actor: character.actor, hpVisibility: undefined, fullAccess: false });
  const effects = character.actor.effects ?? [];
  return (
    <Row
      leading={<Portrait character={character} size={32} />}
      title={character.name}
      detail={hpText(hp) || undefined}
      trailing={
        effects.length > 0 ? (
          // Wraps under itself past five badges, so a long list of conditions never squeezes the name to nothing.
          <span style={{ display: "flex", flexWrap: "wrap", gap: theme.space(0.5), justifyContent: "flex-end", maxWidth: theme.space(30) }}>
            {effects.map((e) => (
              <EffectIcon key={e.id} effect={e} size={20} />
            ))}
          </span>
        ) : undefined
      }
    />
  );
}

type NewCharacterDraft = { name: string; owners: string[]; party: boolean; size: CreatureSize; level: number | null; hpMax: number; ac: number; walk: number; initBonus: number; pp: number; image: ImageRef | null };

/**
 * The quick entry for a new PC: enough for the table, and the player fills
 * in the rest of the page. The DM picks who plays it, and it starts in the
 * party whoever does, so it counts for the party while the DM prepares
 * (docs/design/design-v1-prepared-party.md 3). A player making their
 * own (`owner`) plays it alone, and "Create and place" puts it straight on
 * the map they are looking at. A subpage of the panel, "New character" with
 * "Back to Characters", and Cancel at its foot beside its buttons.
 */
function NewCharacter(props: { formId: string; since: number; onDone(id: string | null, to: LeaveFor): void; close: PanelClose; owner?: string; opened: number }) {
  const actions = useRoomActions();
  const ui = useRoomUi();
  const scope = useRoomScope();
  const view = useRoomView((s) => s.view);
  const shownId = useRoomView((s) => s.sceneId);
  const you = useRoomView((s) => s.you);
  const members = useRoomView((s) => s.view?.members);
  const players = Object.values(members ?? {}).filter((m): m is Member => !!m && m.kind === "player");
  const { initial, start } = useKeptDraft<NewCharacterDraft>(props.formId, () => ({
    name: "",
    owners: props.owner ? [props.owner] : [],
    party: true,
    size: "medium",
    level: null,
    hpMax: 10,
    ac: 12,
    walk: 30,
    initBonus: 0,
    pp: 10,
    image: null,
  }));
  const [name, setName] = useState(initial.name);
  const [owners, setOwners] = useState<string[]>(initial.owners);
  // Kept while a ticked player hides its box, so the character stays in the party if that player leaves.
  const [party, setParty] = useState(initial.party);
  const [size, setSize] = useState<CreatureSize>(initial.size);
  const [level, setLevel] = useState(initial.level);
  const [hpMax, setHpMax] = useState(initial.hpMax);
  const [ac, setAc] = useState(initial.ac);
  const [walk, setWalk] = useState(initial.walk);
  const [initBonus, setInitBonus] = useState(initial.initBonus);
  const [pp, setPp] = useState(initial.pp);
  const [image, setImage] = useState<ImageRef | null>(initial.image);
  const [error, setError] = useState<string | null>(null);
  const draft: NewCharacterDraft = { name, owners, party, size, level, hpMax, ac, walk, initBonus, pp, image };
  const { typed, pending } = usePendingNumbers(draft);
  // Only Create sends the form, so a sheet's swipe springs back once anything in it changed (docs/design/design-v1-sheet-swipe.md 4.5), a number still being typed too.
  useUnsavedSince(typed);
  useKeepDraft(props.formId, typed, start);
  const leave = useLeaveForm(props.formId, typed, JSON.stringify(typed) !== start, (to) => props.onDone(null, to), props.opened, props.since);
  usePanelHeader({ title: "New character", parent: "Characters", id: "new-character", onBack: () => leave.press("back"), armed: leave.asking === "back" ? DISCARD : null, onStay: leave.stay, backTo: ["new-character"] });

  const noPlace = useMemo(() => {
    if (!props.owner || !view) return undefined;
    const scene = placementScene(view, shownId, you?.role === "dm");
    if (!scene) return "No map to place it on yet.";
    const refusal = ownSpotRefusal(view, scene, sizeFootprint(size));
    return refusal ? notPlacedWords(refusal, "this character") : undefined;
  }, [props.owner, view, shownId, you?.role, size]);

  /** `place` is the click that asked to place the character too, or null for Create alone. */
  const create = (place: MouseEvent | null) => {
    if (!name.trim()) {
      setError("Give the character a name.");
      return;
    }
    const id = actions.newId();
    const character = newCharacter({
      id,
      name: name.trim(),
      ownerIds: owners,
      size,
      // A number still being typed counts: Safari on an iPhone leaves the focus in its field as Create is tapped.
      level: typed.level ?? undefined,
      hpMax: typed.hpMax,
      ac: typed.ac,
      walk: typed.walk,
      initBonus: typed.initBonus,
      passivePerception: typed.pp,
      ...(image ? { defaultImage: image } : {}),
      // The mark is the DM's alone, so a player's own character never carries it.
      party: party && !props.owner,
    });
    if (actions.dispatch({ t: "character.create", character }) === null) return;
    if (place && props.owner) {
      // The view already holds the new character, as the op is applied at once on this device.
      const made = { ...character, rev: 0 };
      if (view && you) placeMine(scope, actions, ui, { view: { ...view, characters: { ...view.characters, [id]: made } }, you, shownId, character: made });
      props.close();
    } else if (place) {
      startPlacing(scope, ui, { kind: "character", characterId: id, name: character.name }, howStarted(place));
      props.close({ placing: true });
    }
    props.onDone(id, "back");
  };

  return (
    <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(2), fontSize: theme.font.body14 }}>
      <ImageField about={props.formId} value={image ?? undefined} onChange={setImage} shape="circle" aspect={1} canEdit ring={theme.color.ally} />
      <FieldRow label="Name" fill>
        <TypeAlone aria-label="Name" value={name} maxLength={80} onChange={(e) => (setName(e.target.value), setError(null))} error={error !== null} />
      </FieldRow>
      <FieldRow label="Size" fill>
        <Select<CreatureSize> label="Size" value={size} options={SIZE_OPTIONS} onChange={setSize} />
      </FieldRow>
      <FieldRow label="Level" hint="Sets the Proficiency Bonus. Your classes can set it later.">
        <NumberField label="Level" value={level ?? undefined} min={1} max={20} nullable placeholder="Not set" onCommit={setLevel} onPending={pending("level")} />
      </FieldRow>
      <FieldRow label="Max HP">
        <NumberField label="Max HP" value={hpMax} min={1} max={100_000} onCommit={(n) => n !== null && setHpMax(n)} onPending={pending("hpMax")} />
      </FieldRow>
      <FieldRow label="Armor Class">
        <NumberField label="Armor Class" value={ac} min={0} max={100} onCommit={(n) => n !== null && setAc(n)} onPending={pending("ac")} />
      </FieldRow>
      <FieldRow label="Speed">
        <NumberField label="Speed" value={walk} min={0} max={1000} onCommit={(n) => n !== null && setWalk(n)} onPending={pending("walk")} />
        <span style={{ color: theme.color.textMuted }}>ft</span>
      </FieldRow>
      <FieldRow label="Initiative bonus">
        <NumberField label="Initiative bonus" value={initBonus} min={-20} max={40} onCommit={(n) => n !== null && setInitBonus(n)} onPending={pending("initBonus")} />
      </FieldRow>
      <FieldRow label="Passive Perception">
        <NumberField label="Passive Perception" value={pp} min={0} max={60} onCommit={(n) => n !== null && setPp(n)} onPending={pending("pp")} />
      </FieldRow>
      {props.owner ? (
        <Help>You play this character. The DM can still change it.</Help>
      ) : (
        <Section label="Players">
          {players.length === 0 ? <Help>No players have joined yet. You can pick one later.</Help> : null}
          <div>
            {players.map((m) => (
              <TickBox key={m.id} checked={owners.includes(m.id)} onChange={(on) => setOwners((o) => (on ? [...o, m.id] : o.filter((id) => id !== m.id)))} label={m.name} />
            ))}
          </div>
          {players.some((m) => owners.includes(m.id)) ? null : (
            <TickBox label="In the party" help="Players know it by this name, even before a player plays it. Unticked, players know only its token, which starts with this name and picture." checked={party} onChange={setParty} />
          )}
        </Section>
      )}
      <ErrorText>{error}</ErrorText>
      {noPlace ? <Help>{noPlace}</Help> : null}
      <LeaveRow
        leave={leave}
        main={[
          <Main key="create" onClick={() => create(null)}>
            Create
          </Main>,
          <Main key="place" why={noPlace} onClick={create}>
            Create and place
          </Main>,
        ]}
      />
    </div>
  );
}
