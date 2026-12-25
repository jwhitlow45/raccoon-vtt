import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { Scene, ScenePreset } from "#shared/model.ts";
import { Button } from "../../components/Button.tsx";
import { useHeld } from "../../components/Held.tsx";
import { Loading } from "../../components/Loading.tsx";
import { Note } from "../../components/Panel.tsx";
import { RadioCards, type RadioCardOption } from "../../components/RadioCards.tsx";
import { isComposing } from "../../lib/composing.ts";
import { theme } from "../../lib/theme.ts";
import type { NewSceneKind } from "../scenes/create.ts";
import { likeSummary, newSceneNotes, PLAYERS_SEE, PLAYERS_SEE_NAME, type PlayersSeeNotes } from "./playersSeeRules.ts";

export type PlayersSeeValue = ScenePreset | "like";

/**
 * Players see (docs/design/design-v1-map-discovery.md 8.1 and 9): the radio cards
 * of Room settings, one option a row with its help inside, as a radio
 * group named Players see and described by the chosen option's help, or
 * by `none` while nothing is chosen (Custom).
 *
 * `like` adds the new scene form's fourth option, named for the scene on
 * the DM's screen and described by what it copies. `notes` adds a sentence
 * to a card's own help, so it describes that card's radio too. While
 * `busy`, a change on its way, a tap does nothing and `working` (the
 * caller's, after the shared delay) says what the server is doing.
 */
export function PlayersSeeChoice(props: {
  value: PlayersSeeValue | null;
  like?: { name: string; summary: string } | null;
  notes?: PlayersSeeNotes;
  /** The words that describe the group while no option is chosen, kept mounted as a polite status. */
  none?: ReactNode;
  disabled?: boolean;
  busy?: boolean;
  /** The room search's anchor id (features/search/entry.ts), on the scene settings' choice alone. */
  search?: string;
  working?: string | null;
  onChange(value: PlayersSeeValue): void;
}) {
  const disabled = useHeld(props.disabled);
  const cards = [...PLAYERS_SEE, ...(props.like ? [{ value: "like" as const, label: `Like ${props.like.name}`, help: props.like.summary }] : [])];
  const options: RadioCardOption<PlayersSeeValue>[] = cards.map((card) => {
    const note = props.notes?.[card.value];
    if (!note) return card;
    const help = (
      <>
        {/* Like's summary is a list with no full stop of its own. */}
        {card.help.endsWith(".") ? card.help : `${card.help}.`} <span style={note.warning && !disabled ? { color: theme.color.warning } : undefined}>{note.text}</span>
      </>
    );
    return { ...card, help };
  });
  return (
    <RadioCards<PlayersSeeValue>
      radiogroup
      search={props.search}
      legend={PLAYERS_SEE_NAME}
      value={props.value}
      options={options}
      none={props.none}
      disabled={props.disabled}
      busy={props.busy}
      // The status line is already the live region, so the wait inside it says nothing of its own, and the caller has waited the delay.
      status={props.working ? <Loading small live={false} delay={0} text={props.working} /> : null}
      onChange={props.onChange}
    />
  );
}

/**
 * Players see where a scene is made (8.1, 8.2): the new scene form under
 * Kind of scene, and the Universal VTT dialog in place of its fog choice.
 * It starts on the room's default for the kind and offers Like the scene
 * on the DM's screen. That a map image steps down from Explore, and that
 * Explore shows all of a map with no walls, stand in the help of the cards
 * they are about, whatever is chosen, so a choice moves nothing.
 */
export function NewScenePlayersSee(props: {
  kind: NewSceneKind;
  setting: ScenePreset | undefined;
  value: PlayersSeeValue;
  /** The scene on the DM's screen, which Like copies. */
  like: Scene | undefined;
  /** The new scene's map would have nothing that blocks sight. */
  wallless: boolean;
  disabled?: boolean;
  onChange(value: PlayersSeeValue): void;
}) {
  const { kind, setting, like, wallless } = props;
  return (
    <PlayersSeeChoice
      value={props.value}
      like={like ? { name: like.name, summary: likeSummary(like) } : null}
      notes={newSceneNotes(kind, setting, like, wallless)}
      disabled={props.disabled}
      onChange={props.onChange}
    />
  );
}

/** A warning in a polite status kept mounted, so it is heard as it comes. Empty, it takes no room. */
export function WarningStatus(props: { text: string | null }) {
  return (
    <div role="status" style={props.text ? { marginTop: theme.space(1) } : undefined}>
      {props.text ? <Note>{props.text}</Note> : null}
    </div>
  );
}

/**
 * The question a change that forgets something asks first, under the
 * control that asked (8.1): its words in a polite status kept mounted,
 * then Cancel and Change. Focus stays on the control through the question,
 * as an untick's does, and Escape anywhere around it answers no (`useAsk`).
 */
export function AskFirst(props: { question: string | null; label: string; busy?: boolean; onCancel(): void; onConfirm(): void }) {
  const open = props.question !== null;
  // Closed, only the empty status is left, which takes no room in its control's box.
  return (
    <div
      role={open ? "group" : undefined}
      aria-label={open ? props.label : undefined}
      data-ask-first={open ? true : undefined}
      style={
        open
          ? {
              display: "grid",
              gap: theme.space(2),
              marginTop: theme.space(2),
              padding: theme.space(3),
              borderRadius: theme.radius.md,
              border: `${theme.line.border}px solid ${theme.color.border}`,
              background: theme.color.bg,
              minWidth: 0,
            }
          : undefined
      }
    >
      <p role="status" style={{ margin: 0, fontSize: theme.font.body14, lineHeight: theme.leading.body, overflowWrap: "anywhere" }}>
        {props.question}
      </p>
      {open ? (
        <div style={{ display: "flex", gap: theme.space(2), flexWrap: "wrap" }}>
          <Button size="sm" onClick={props.onCancel}>
            Cancel
          </Button>
          <Button size="sm" variant="primary" busy={props.busy} onClick={props.onConfirm}>
            Change
          </Button>
        </div>
      ) : null}
    </div>
  );
}

/**
 * A question's state for one place: what it asks, the change it holds, and
 * the element that had focus when it last asked, which gets it back once
 * answered, as long as it is still on the page. A second question takes
 * the control that asked it, so focus goes back to the choice the DM made
 * last, and `dismiss` closes a question without moving focus, for a
 * change that goes at once or a fold that closes over it.
 *
 * Its words come from the room as it stood when it asked, so it also closes
 * once what they were `about` has changed (components/kinds/asking.ts
 * aboutOf), as by another DM.
 */
export function useAsk<T>(about: string): {
  asking: { text: string; change: T } | null;
  ask(text: string, change: T): void;
  answer(): T | null;
  cancel(): void;
  dismiss(): void;
  onKeyDown(e: KeyboardEvent<HTMLElement>): void;
} {
  const [asked, setAsking] = useState<{ text: string; change: T; about: string } | null>(null);
  const asking = asked?.about === about ? asked : null;
  const opener = useRef<HTMLElement | null>(null);
  const back = () => {
    const el = opener.current;
    opener.current = null;
    if (el?.isConnected) el.focus();
  };
  const cancel = () => {
    setAsking(null);
    back();
  };
  const outdated = asked !== null && asking === null;
  useEffect(() => {
    if (!outdated) return;
    setAsking(null);
    // Nobody pressed anything, so the focus stays where it is, unless it was in the question.
    if (document.activeElement === null || document.activeElement === document.body) back();
    else opener.current = null;
  }, [outdated]);
  return {
    asking,
    ask: (text, change) => {
      const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      // Focus on a question's own buttons is no control to go back to.
      if (!active?.closest("[data-ask-first]")) opener.current = active;
      setAsking({ text, change, about });
    },
    answer: () => {
      const change = asking?.change ?? null;
      setAsking(null);
      back();
      return change;
    },
    cancel,
    dismiss: () => {
      setAsking(null);
      opener.current = null;
    },
    onKeyDown: (e) => {
      if (!asking || e.key !== "Escape" || isComposing(e.nativeEvent)) return;
      e.preventDefault();
      e.stopPropagation();
      cancel();
    },
  };
}
