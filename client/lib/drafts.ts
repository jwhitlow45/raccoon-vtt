import { scopeSlot } from "../state/scope.ts";

/*
 * What forms hold that is not sent yet, kept apart from the swipe that reads
 * it (sheetSwipe.ts), so a feature's plain module can ask before it turns a
 * panel's page.
 */

/**
 * How a form asks before something other than its own button takes it away,
 * such as the close of its sheet or another tab (components/useLeaveAsk.tsx).
 * A form that keeps what it holds while it is away has none.
 */
export type Asker = {
  /** Whether its question stands. */
  stands(): boolean;
  /** Puts the question, with the way out that Discard then goes on with, or takes back one that stands. False where nothing would be lost by now, and the way out goes on. */
  ask(go: () => void): boolean;
};

/** One press brings up one question: the one that stands, which the press takes back, else the newest form's. False where none asks. */
export function asksFirst(askers: readonly Asker[], go: () => void): boolean {
  const standing = askers.find((asker) => asker.stands());
  if (standing) return standing.ask(go);
  return askers.toReversed().some((asker) => asker.ask(go));
}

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
  /** The Room page's part around a question: given how the press goes on, what it goes on with instead, and what it does once the question stands. */
  room: ((go: () => void) => { go(): void; asked(): void }) | null = null;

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
    const askers = [...this.panels].flatMap(([id, drafts]) => (goes(id) ? drafts.askers() : []));
    if (askers.length === 0) return false;
    const around = this.room?.(go) ?? null;
    if (!asksFirst(askers, around?.go ?? go)) return false;
    around?.asked();
    return true;
  }

  /** Runs a press that turns a panel's page from outside the panel, once the forms on the page that shows have let it. */
  leaveFirst(panelId: string, go: () => void): void {
    if (!this.asks((id) => id === panelId, go)) go();
  }
}

export const panelDraftsSlot = scopeSlot(() => new PanelDrafts());
