import { scopeSlot } from "../state/scope.ts";
import type { RoomView } from "../state/types.ts";
import type { PanelHow } from "../state/panels.ts";

/*
 * What forms hold that is not sent yet, kept apart from the swipe that reads
 * it (sheetSwipe.ts), so a feature's plain module can ask before it turns a
 * panel's page.
 */

/*
 * Whoever wants to take a page away asks all the forms it would take, one
 * after the other, each in sight, and one question stands at a time. What
 * was typed goes by Discard alone, and every way out comes to its end.
 */

/**
 * How a form asks before something other than its own button takes it away,
 * such as the close of its sheet or another tab (components/useLeaveAsk.tsx).
 * A form that keeps what it holds while it is away has none.
 */
export type Asker = {
  /** Whether its question stands, where it can be seen. */
  stands(): boolean;
  /**
   * Puts the question and brings it into sight, with what Discard then goes on
   * with, or takes back one that stands. False where nothing would be lost by
   * now, and the next form has its turn.
   */
  ask(go: () => void): boolean;
};

/**
 * Asks of a press that would take all these forms. The one whose question
 * stands hears it first, which takes the question back, and else the newest.
 * Its Discard asks of those that are left, so `go` runs once none is. False
 * where none asks, and `go` is the caller's to run.
 */
export function asksFirst(askers: () => readonly Asker[], go: () => void): boolean {
  const now = askers();
  const standing = now.find((asker) => asker.stands());
  const next = () => {
    if (!asksFirst(askers, go)) go();
  };
  return [...(standing ? [standing] : []), ...now.toReversed().filter((asker) => asker !== standing)].some((asker) => asker.ask(next));
}

/** The question of a form on its way out that stands in a room, by what takes it back. */
export class StandingQuestion {
  private stay: (() => void) | null = null;
  /** Puts another in its place, whoever opened either: two red buttons in two forms would leave it open what the next press is an answer to. */
  put(stay: () => void): void {
    if (this.stay !== stay) this.stay?.();
    this.stay = stay;
  }
}

export const questionSlot = scopeSlot(() => new StandingQuestion());

/** Why what a form holds can no longer be saved, as a sentence: its creature was given away, say. Null while it can. */
export type Stops = (s: Pick<RoomView, "view" | "you" | "projectedSceneId">) => string | null;

/** What a form holds, in words that go on from "Not saved:", and what stops it. */
export type HeldForm = { of: string; stops: Stops };

/**
 * The forms that hold something, for the day the right to one goes: nobody
 * could save it then, or find its question on the page. Each lets go of its
 * panel by itself (components/useLeaveAsk.tsx), and the person is told once
 * what was lost (components/heldForms.ts LostForms).
 */
export class HeldForms {
  private readonly forms = new Map<symbol, HeldForm>();
  private knows = false;
  hold(key: symbol, form: HeldForm | null): void {
    if (form) this.forms.set(key, form);
    else this.forms.delete(key);
  }
  /** Runs a press of this person's own that takes more than one thing away, such as Clear build. What it stops is let go of, and not news to them. */
  knowingly(press: () => void): void {
    this.knows = true;
    try {
      press();
    } finally {
      this.knows = false;
    }
  }
  /** Lets go of those that the room as it is now stops, and returns them by why. */
  takeStopped(s: Parameters<Stops>[0]): Map<string, string[]> {
    const lost = new Map<string, string[]>();
    for (const [key, { of, stops }] of [...this.forms]) {
      const why = stops(s);
      if (why === null) continue;
      this.forms.delete(key);
      lost.set(why, [...(lost.get(why) ?? []), of]);
    }
    return this.knows ? new Map() : lost;
  }
}

export const heldFormsSlot = scopeSlot(() => new HeldForms());

/**
 * The drafts a surface's content reports
 * (docs/design/design-v1-sheet-swipe.md 4.6): text or a choice typed or
 * picked that only a later button sends, while it differs from where it
 * started. Each surface keeps one and provides it to what it shows.
 */
export class DraftRegistry {
  private readonly on = new Map<symbol, Asker | null>();
  private readonly listeners = new Set<() => void>();
  report(key: symbol, unsaved: boolean, asker: Asker | null = null): void {
    if (unsaved ? this.on.get(key) === asker && this.on.has(key) : !this.on.has(key)) return;
    if (unsaved) this.on.set(key, asker);
    else this.on.delete(key);
    for (const listener of [...this.listeners]) listener();
  }
  any(): boolean {
    return this.on.size > 0;
  }
  /** Those that ask, the newest last. */
  askers(): Asker[] {
    return [...this.on.values()].filter((asker) => asker !== null);
  }
  /** Hears each change at once, within the press that made it. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }
}

/**
 * What the forms in the panels hold, by panel, for what closes a panel or
 * turns its page from outside it. Per Room page, so a "view as a player" asks
 * of its own panels alone.
 */
export class PanelDrafts {
  private readonly panels = new Map<string, DraftRegistry>();
  private readonly listeners = new Set<() => void>();
  /** What the Room page lends while it is mounted (pages/panelAsks.ts). */
  room: {
    /** Its part around a question: given how the press goes on, what it goes on with instead, and what it does once the question stands. */
    around(go: () => void): { go(): void; asked(): void };
    /** Brings a panel into sight for its question: the sheet or the side panel it is hidden with, and the upper place where only one of two has room. Returns what puts the panels back before the press goes on. */
    bring(panelId: string): () => void;
    /** Which panels leave the page as this one opens. */
    opens(panelId: string, how?: PanelHow): (panelId: string) => boolean;
    /** The page a panel shows, by its header's id (features/panels.ts PanelHeader), null on its first. */
    page(panelId: string): string | null;
  } | null = null;

  /** A panel's own, the same one as often as it is drawn anew. */
  of(panelId: string): DraftRegistry {
    let drafts = this.panels.get(panelId);
    if (!drafts) {
      this.panels.set(panelId, (drafts = new DraftRegistry()));
      drafts.subscribe(() => {
        for (const listener of [...this.listeners]) listener();
      });
    }
    return drafts;
  }

  /** Whether a form in any panel would ask now. */
  waits = (): boolean => [...this.panels.values()].some((drafts) => drafts.askers().length > 0);

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  /** Whether a form in one of the panels that go has asked, and the press waits for its answer: Discard goes on with `go`. */
  asks(goes: (panelId: string) => boolean, go: () => void): boolean {
    const askers = () => [...this.panels].flatMap(([id, drafts]) => (goes(id) ? drafts.askers().map((asker) => this.inSight(id, asker)) : []));
    if (askers().length === 0) return false;
    const around = this.room?.around(go) ?? null;
    if (!asksFirst(askers, around?.go ?? go)) return false;
    around?.asked();
    return true;
  }

  /** A form's own, with its panel brought into sight as it asks. */
  private inSight(panelId: string, asker: Asker): Asker {
    return {
      stands: asker.stands,
      ask: (go) => {
        let back: (() => void) | undefined;
        const asked = asker.ask(() => {
          back?.();
          go();
        });
        if (asked) back = this.room?.bring(panelId);
        return asked;
      },
    };
  }

  /** Runs a press that turns a panel's page from outside the panel, once the forms on the page that shows have let it. */
  leaveFirst(panelId: string, go: () => void): void {
    if (!this.asks((id) => id === panelId, go)) go();
  }

  /**
   * Runs a press that opens a panel at a page of its choice, such as a search
   * result, before any of it is done: the forms in the panels that go have
   * let it, and where `turns` says that the page the panel shows goes too,
   * those on that page.
   */
  openFirst(panelId: string, how: PanelHow | undefined, turns: (page: string | null) => boolean, go: () => void): void {
    const { room } = this;
    const goes = room?.opens(panelId, how);
    if (!room || !goes || !this.asks((id) => goes(id) || (id === panelId && turns(room.page(id))), go)) go();
  }
}

export const panelDraftsSlot = scopeSlot(() => new PanelDrafts());
