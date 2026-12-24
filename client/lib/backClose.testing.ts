import type { ReactElement } from "react";
import { hookPage } from "../components/testing/hooks.ts";
import { isOverlayEntry, type EntryStep, type HistoryLike } from "./backClose.ts";

/** A session history: entries with a state, and Back and Forward that report popstate later, as browsers do. */
export class FakeHistory implements HistoryLike {
  entries: unknown[] = [{ page: "room" }];
  index = 0;
  queued: (() => void)[] = [];
  onPop: (state: unknown) => void = () => {};

  get state(): unknown {
    return this.entries[this.index];
  }
  pushState(data: unknown): void {
    this.entries = [...this.entries.slice(0, this.index + 1), data];
    this.index += 1;
  }
  replaceState(data: unknown): void {
    this.entries[this.index] = data;
  }
  /** Set for a page that stands one entry earlier than the browser told it, as after a push just as a reload began: the browser knows no entry it names. */
  astray = false;
  /** The step onto the entry behind, where the Navigation API shows it as the same page. */
  stepBehind(): EntryStep | null {
    if (this.astray) return () => new Promise((_, refused) => this.queued.push(() => refused(new DOMException("Invalid key", "InvalidStateError"))));
    const page = (state: unknown) => (state as { page?: string } | null)?.page;
    if (this.index === 0 || page(this.entries[this.index - 1]) !== page(this.state)) return null;
    return () => {
      this.back();
      return new Promise((went) => this.queued.push(() => went(undefined)));
    };
  }
  /** What a router's navigate() does: a new page on top. */
  navigate(state: unknown): void {
    this.pushState(state);
  }
  back(): void {
    this.queued.push(() => {
      if (this.index === 0) return;
      this.index -= 1;
      this.onPop(this.state);
    });
  }
  /** The user's own Back. */
  userBack(): void {
    this.back();
  }
  /** The user's own Forward. */
  userForward(): void {
    this.queued.push(() => {
      if (this.index === this.entries.length - 1) return;
      this.index += 1;
      this.onPop(this.state);
    });
  }
  flush(): void {
    while (this.queued.length > 0) this.queued.shift()!();
  }
}

/** The history the page's closer writes to now, and the closer's own popstate listener. The closer is made once, as in the browser, so a test swaps the history under it. */
const page = { history: new FakeHistory(), popped: (_e: { state: unknown }) => {} };

/** A phone's window, as far as a dialog and the closer read it. Put in place after the imports, some of which listen to a window when there is one. */
function openWindow(): void {
  Object.assign(globalThis, {
    window: {
      innerWidth: 390,
      innerHeight: 844,
      history: {
        get state() {
          return page.history.state;
        },
        pushState: (data: unknown) => page.history.pushState(data),
        replaceState: (data: unknown) => page.history.replaceState(data),
        back: () => page.history.back(),
      },
      addEventListener: (type: string, heard: typeof page.popped) => {
        if (type === "popstate") page.popped = heard;
      },
      removeEventListener() {},
    },
  });
}

/**
 * A room whose floating parts run their own hooks and share the page's Back
 * closer (useBackClose) over a history of its own. React renders what a Back
 * changed before the browser reports the next one. Close or unmount what a
 * test opened before it ends, since the closer outlives it.
 */
export function floating(...providers: readonly ReactElement[]) {
  if (typeof window === "undefined") openWindow();
  const history = new FakeHistory();
  // Home behind the room, so a Back that leaves the room shows.
  history.entries = [{ page: "home" }, { page: "room" }];
  history.index = 1;
  page.history = history;
  const react = hookPage(...providers);
  history.onPop = (state) => {
    page.popped({ state });
    react.settle();
  };
  const settle = () => {
    react.settle();
    history.flush();
  };
  return {
    history,
    mount: react.mount,
    /** Renders what a press changed, and lets the history catch up. */
    settle,
    /** The viewer's Back, `times` pressed before the browser reports the first. */
    back(times = 1) {
      for (let i = 0; i < times; i++) history.userBack();
      history.flush();
      settle();
    },
    /** The viewer's Forward. */
    forward() {
      history.userForward();
      history.flush();
      settle();
    },
    /** Whether the next Back is the room's to take, not the browser's to leave with. */
    get held() {
      return isOverlayEntry(history.state);
    },
    /** Whether the page is still the room. */
    get inRoom() {
      return (history.state as { page: string }).page === "room";
    },
  };
}
export type Floating = ReturnType<typeof floating>;
