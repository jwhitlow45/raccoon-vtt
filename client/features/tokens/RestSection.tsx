import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { clockNow } from "#shared/calendar.ts";
import type { Actor, Character, ClassResource } from "#shared/model.ts";
import { REST_IN_FIGHT } from "#shared/permissions.ts";
import { hasSlots } from "#shared/rules/spellSlots.ts";
import type { ActorTarget } from "#shared/protocol.ts";
import { capitalized } from "#shared/text.ts";
import { NumberField } from "../../components/DraftField.tsx";
import { FieldRow } from "../../components/Field.tsx";
import { Held } from "../../components/Held.tsx";
import { aboutOf, Act, ActionRow, Acts, Leave, Main } from "../../components/kinds/index.ts";
import { Help, Section } from "../../components/Panel.tsx";
import { LeaveStep, useLeaveAsk } from "../../components/useLeaveAsk.tsx";
import { showOpened } from "../../lib/reveal.ts";
import { useUnsavedInput } from "../../lib/sheetSwipe.ts";
import { theme } from "../../lib/theme.ts";
import { useRoomActions, useRoomStore, useRoomUi, useRoomView } from "../../state/view.ts";
import { restNote } from "../clock/words.ts";
import { hiddenModules } from "../modules/gate.ts";
import { HiddenHere, useFeaturesHere } from "../modules/Gate.tsx";
import { reasonText, restBackText } from "../resources/logic.ts";
import { HitDiceCount, HitDiceRows } from "../slots/HitDiceRows.tsx";
import { dieRows, NOT_SPENT, unspentDie, type TypedDice } from "../slots/logic.ts";
import { MAX_HP_AMOUNT } from "./hpInput.ts";
import { dispatchRest } from "./partyRestNews.ts";
import { canRest as mayRest, fightStopsRest, NO_REST, RestController, restName, restStops, type RestKind } from "./restCard.ts";

const KINDS: { value: RestKind; label: string }[] = [
  { value: "short", label: "Short Rest…" },
  { value: "long", label: "Long Rest…" },
];

/**
 * A classless creature's Long Rest leaves what it restores beyond HP to its
 * sheet, naming spell slots only while Spell slots shows (D-261127-711).
 */
export function sheetWords(tracked: boolean, slots: boolean): string {
  const features = tracked ? "other features" : "features";
  return slots ? `Spell slots and ${features} are on your sheet.` : `${capitalized(features)} are on your sheet.`;
}

/** Why a player's choice is off, in the server's own words for the same rest (state/store.ts refusalText). */
const REST_WAITS = reasonText({ message: REST_IN_FIGHT, text: REST_IN_FIGHT });

/** Why nothing can be chosen, over the choice. Focus comes here from script when the card that had it goes with the choice. */
function RestLine(props: { id: string; children: ReactNode }) {
  return (
    <div id={props.id} tabIndex={-1} data-focus-home="">
      <Help>{props.children}</Help>
    </div>
  );
}

/**
 * What a chosen rest draws, up to its buttons. When it goes with focus
 * inside it, after a Finish, a Cancel, or a fight that starts, focus goes
 * on to the line that says why nothing can be chosen, else to the rest
 * whose card it was (D-261222-082).
 */
function RestCardBox(props: { kind: RestKind; children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  const kind = useRef(props.kind);
  kind.current = props.kind;
  useLayoutEffect(() => {
    const el = root.current;
    const section = el?.closest("section");
    return () => {
      if (!el?.contains(document.activeElement)) return;
      // Once the commit is done, so the line it draws can take it.
      queueMicrotask(() => {
        // Still there: React's development double mount, not a close.
        if (el.isConnected || (document.activeElement !== null && document.activeElement !== document.body)) return;
        section?.querySelector<HTMLElement>(`[data-focus-home], [data-rest-open="${kind.current}"]:enabled`)?.focus();
      });
    };
  }, []);
  useLayoutEffect(() => {
    // The choice alone would read as a rest already taken, at the foot of a phone's sheet with the card and its Finish under the edge.
    const card = root.current;
    const choice = card?.closest("section")?.querySelector<HTMLElement>("[data-rest-choice]");
    if (!card || !choice || showOpened(choice, card)) return;
    // Without room for both, the card says which rest it is as well. By keys the focus is still on the choice, which stays in sight.
    if (!choice.querySelector(":focus-visible")) showOpened(card);
  }, [props.kind]);
  return (
    // The section's own spacing (components/Panel.tsx Section), so the box moves nothing.
    <div ref={root} data-rest-card="" style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(2) }}>
      {props.children}
    </div>
  );
}

/**
 * Finish takes the focus from whatever its wait turns off: the card's
 * fields, dice and Cancel, and the rest choice over them. Safari leaves
 * focus where it was when a button is pressed, and a control that goes off
 * drops it to the page, where RestCardBox finds nothing to hand on. Focus
 * anywhere else stays.
 */
function takeFocus(finish: HTMLElement): void {
  const at = finish.ownerDocument.activeElement;
  const held = at === finish ? null : at?.closest("[data-rest-card], [data-rest-choice]");
  if (held && held.closest("section") === finish.closest("section")) finish.focus({ preventScroll: true });
}

/**
 * Short and long rests (features section 15, shared/rules/rest.ts), for the
 * DM and the creature's owner. For a creature without classes, rolling the
 * Hit Point Dice is the player's, so a short rest asks for the HP they gave
 * and the app keeps no count of them. A character with classes spends its
 * dice on the card's own rows instead (below). Each rest is one tap more
 * after choosing it, so a stray tap never resets a creature.
 *
 * Rolling Initiative stops a rest (SRD 5.2.1 "Short Rest", "Long Rest"),
 * so while a player's copy holds a fight the choice is off, with the line
 * that says why, and the server refuses the op too (D-261222-320). A table
 * may still want one mid-fight, after a skip ahead or for a creature far
 * from it, so the DM's choice stays, and a running fight only says what
 * players cannot do, once a rest is chosen.
 *
 * Finish waits for the server's answer (restCard.ts). Taken, the card
 * closes and a toast says the result, also when the card is gone by then.
 * Refused, the card stays with the server's words under its buttons. Until
 * then the card's fields and dice are off and keep what they hold: the
 * rest is sent, so an HP changed or a die rolled now would miss it, and be
 * gone with the card.
 *
 * A character's class resources come back with the rest, so a chosen rest
 * names those it restores (docs/design/design-v1-combat-controls.md 7.2).
 *
 * With `character` and its classes (docs/design/design-v1-slots.md 3.3), a
 * count of its Hit Point Dice stands under the rest choice, and the Short
 * Rest card rolls them one at a time on the server's dice, each healing at
 * once, in place of the typed HP. Cancel after a roll keeps what the dice
 * did, and Finish restores what the rest restores, with no heal. A roll
 * typed and not spent is no part of the rest, so Finish stops at its field
 * and says so there.
 *
 * Hit Point Dice hidden on this device take the count line and the dice
 * words, Spell slots the slot words, and the section's foot names them
 * with their Show (docs/design/design-v1-features.md 3 and 6, the rest
 * home). The Short Rest card's dice rows and Constitution field stay, so a
 * rest still spends the dice it rolls (D-261127-300).
 *
 * A rest of one creature never moves the room's clock, since two players
 * resting would move it twice. With a clock running, the DM's Long Rest
 * says when the character last finished one and the earliest next start
 * (docs/design/design-v1-calendar.md 4.5). The stamp is the DM's alone.
 */
export function RestSection(props: {
  actor: (Pick<Actor, "hp" | "life"> & Partial<Pick<Actor, "srdId">>) | undefined;
  target: ActorTarget;
  resources?: readonly ClassResource[];
  /** The character the creature plays, whose classes count its Hit Point Dice and spell slots. */
  character?: Character;
  /** The room search's anchors (features/search/entry.ts) on each rest's choice, where a creature's Long Rest is a result of its own: a character's page. */
  search?: { short: string; long: string; hitDice?: string };
}) {
  const actions = useRoomActions();
  const ui = useRoomUi();
  const store = useRoomStore();
  const [card, setCard] = useState(NO_REST);
  const [control] = useState(() => new RestController({ read: () => store.getState(), dispatch: (op, opts) => dispatchRest(store, actions.dispatch)(op, opts), notify: (text, tone) => ui.notify(text, tone) }, setCard));
  const [heal, setHeal] = useState<number | null>(null);
  // The HP typed and not yet committed: a press on Finish can leave focus in the field, which commits on blur (components/DraftField.tsx onPending).
  const typed = useRef<number | null | undefined>(undefined);
  const [typing, setTyping] = useState<number | null | undefined>(undefined);
  const [rolls, setRolls] = useState<TypedDice>({});
  const canRest = mayRest(props.actor);
  const blocked = useRoomView(fightStopsRest);
  const closed = !canRest || blocked;
  const kind = closed ? null : card.kind;
  const waiting = kind !== null && card.waiting !== null;
  const lineId = useId();
  useLayoutEffect(() => {
    if (closed) control.block();
  }, [closed, control]);
  // A card goes with its creature, since one section can be drawn for another creature next, and with the section.
  const creature = "tokenId" in props.target ? props.target.tokenId : props.target.characterId;
  useLayoutEffect(() => () => control.block(), [creature, control]);
  // A rest chosen and not yet finished keeps the sheet from a swipe's close: only its button sends it (docs/design/design-v1-sheet-swipe.md 4.5). One already sent has nothing left to lose: a toast tells its result.
  useUnsavedInput(kind !== null && !waiting);
  // Every other way out asks only once something is typed: a rest that was only chosen is chosen again with one tap.
  const regained = typing === undefined ? heal : typing;
  const name = useRoomView((s) => restName(s, props.target));
  const leaving = useLeaveAsk({
    unsaved: kind !== null && !waiting && (regained !== null || Object.values(rolls).some((die) => die !== undefined && die.text.trim() !== "")),
    about: aboutOf(creature, kind, regained, rolls),
    leave: () => control.cancel(),
    of: `the ${kind === "long" ? "Long" : "Short"} Rest of ${name}`,
    stops: restStops(props.target),
  });
  const fighting = useRoomView((s) => !!s.view?.encounter);
  const character = props.character;
  const here = useFeaturesHere();
  // With no role known the choices are Everything, which hides nothing.
  const hidden = hiddenModules(here.role ?? "dm", here.choices);
  const diceShown = !hidden.has("hitDice");
  const back = kind ? restBackText(props.resources, kind, character?.spent, hidden) : null;
  const dieLines = dieRows(character);
  const dice = dieLines.length > 0;
  const slots = hasSlots(character?.classes) && !hidden.has("spellSlots");
  const tracked = (props.resources?.length ?? 0) > 0;
  const note = useRoomView((s) => {
    const clock = s.view?.clock;
    if (!clock || s.you?.role !== "dm" || kind !== "long") return null;
    const target = props.target;
    const token = "tokenId" in target ? s.view?.tokens[target.tokenId] : undefined;
    const characterId = "characterId" in target ? target.characterId : token?.actor && "ref" in token.actor ? token.actor.ref : undefined;
    const character = characterId === undefined ? undefined : s.view?.characters[characterId];
    if (!character) return null;
    return restNote({ name: character.name, stamp: character.longRest, clockId: clock.id, now: clockNow(clock, s.view?.encounter), calendar: clock.calendar, movesClock: false });
  });

  const choose = (next: RestKind) => {
    // A card opened anew holds nothing typed into the last one.
    if (kind === null) {
      setHeal(null);
      setRolls({});
    }
    control.choose(props.target, next);
  };
  const finish = (button: HTMLElement) => {
    const left = kind === "short" ? unspentDie(dieLines, rolls) : null;
    if (left !== null) {
      setRolls((all) => ({ ...all, [left]: { ...all[left]!, error: NOT_SPENT } }));
      button.closest("section")?.querySelector(`[data-hit-die="${left}"]`)?.querySelector("input")?.focus();
      return;
    }
    // Read before the focus moves, which commits the field: this press still holds the drawing from before.
    const hp = typed.current === undefined ? heal : typed.current;
    takeFocus(button);
    control.finish(props.target, dice ? null : hp);
  };

  return (
    <Section label="Rest">
      {!canRest ? <RestLine id={`${lineId}-hp`}>A rest needs at least 1 Hit Point.</RestLine> : null}
      {blocked ? <RestLine id={`${lineId}-fight`}>{REST_WAITS}</RestLine> : null}
      {/* Each opens its card under both. A second tap keeps the card, so a double tap never closes it, and Cancel in it does. */}
      <div data-rest-choice="">
        <Acts label="Rest">
          {KINDS.map((k) => (
            <Act key={k.value} data-rest-open={k.value} search={props.search?.[k.value]} aria-expanded={kind === k.value} disabled={closed || waiting} aria-describedby={blocked ? `${lineId}-fight` : undefined} onClick={() => choose(k.value)}>
              {k.label}
            </Act>
          ))}
        </Acts>
      </div>
      {character && dice && diceShown ? <HitDiceCount character={character} search={props.search?.hitDice} /> : null}
      {kind ? (
        <RestCardBox kind={kind}>
          {/* Only once a rest is chosen, so it adds nothing to every creature's panel during a fight (docs/design/design-v1-token-panel.md 3.8). */}
          {fighting ? <Help>A fight is running, so players cannot rest until it ends. You can still rest any creature.</Help> : null}
          {kind === "short" && character && dice ? (
            <>
              <Help>Spend Hit Point Dice one at a time. Each one heals at once.</Help>
              {back ? <Help tone="info">{back}</Help> : null}
              <Held held={waiting}>
                <HitDiceRows character={character} actor={props.actor} typed={rolls} onTyped={setRolls} />
              </Held>
            </>
          ) : kind === "short" ? (
            <>
              <Help>{`Roll each Hit Point Die you spend and add your Constitution modifier, at least 1 HP a die. Keep count of the dice on your sheet${character ? ", or add your classes in Uses to count and roll them here." : "."}`}</Help>
              {back ? <Help tone="info">{back}</Help> : null}
              <Held held={waiting}>
                <FieldRow label="HP regained">
                  <NumberField label="HP regained from Hit Point Dice" value={heal ?? undefined} min={0} max={MAX_HP_AMOUNT} nullable placeholder="0" onCommit={setHeal} onPending={(hp) => setTyping((typed.current = hp))} />
                </FieldRow>
              </Held>
            </>
          ) : (
            <>
              <Help>
                {dice
                  ? `All HP back, ${diceShown ? "every spent Hit Point Die back, " : ""}${slots ? "every spell slot back, " : ""}Temporary HP gone, one less Exhaustion level, and Legendary Resistance reset.`
                  : `All HP back, Temporary HP gone, one less Exhaustion level, and Legendary Resistance reset. ${sheetWords(tracked, !hidden.has("spellSlots"))}`}
              </Help>
              {back ? <Help tone="info">{back}</Help> : null}
              {note ? <Help tone="info">{note}</Help> : null}
            </>
          )}
          <div>
            <ActionRow
              main={
                <Main busy={waiting} busyWords="Resting" onClick={(e) => finish(e.currentTarget)}>
                  {kind === "short" ? "Finish the Short Rest" : "Finish the Long Rest"}
                </Main>
              }
              leave={
                <Leave disabled={waiting} onClick={leaving.press}>
                  Cancel
                </Leave>
              }
            />
            {leaving.asking ? (
              <div style={{ paddingTop: theme.space(4) }}>
                <LeaveStep leave={leaving} />
              </div>
            ) : null}
            {/* Drawn with the card, before it has words, so a screen reader hears them come. */}
            <div role="status">
              {card.refused !== null && !waiting ? (
                <div style={{ paddingTop: theme.space(2) }}>
                  <Help tone="error">{card.refused}</Help>
                </div>
              ) : null}
            </div>
          </div>
        </RestCardBox>
      ) : null}
      {/* On the character's own page a viewer who may add classes holds the slot parts already (D-261127-423). */}
      {character ? <HiddenHere home="rest" holder={"characterId" in props.target ? { ...character, mayAdd: true } : character} /> : null}
    </Section>
  );
}
