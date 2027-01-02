import type { BrowserContext, Page } from "playwright-core";
import { waitFor, type ConsoleWatch } from "../harness.ts";
import { opensAnew } from "./opensAnew.ts";

type Op = Record<string, unknown> & { t: string };

/**
 * A second page of a person's own, whose ops of one kind can wait at its
 * socket, so that what someone else does reaches the room first
 * (docs/design/design-v1-one-roll-once.md 9). The page goes on hearing the
 * room meanwhile, unless it is told to hear nothing: then it still shows what
 * it had as its op is let go.
 */
export class HeldOps {
  readonly page: Page;
  /** Each op the page sent, once, by its load and its number there. */
  readonly #sent = new Map<string, Op>();
  #loads = 0;
  #hold: string | null = null;
  #deaf = false;
  #waiting: (() => void)[] = [];
  #unheard: (() => void)[] = [];

  private constructor(page: Page) {
    this.page = page;
  }

  static async open(context: BrowserContext, url: string, watch: ConsoleWatch): Promise<HeldOps> {
    const page = await context.newPage();
    watch.attach(page);
    const held = new HeldOps(page);
    await page.routeWebSocket(/\/ws\?room=/, (socket) => {
      const upstream = socket.connectToServer();
      socket.onMessage((m) => {
        const text = String(m);
        const msg = JSON.parse(text) as { t: string; n?: number; op?: Op };
        const key = `${held.#loads}:${msg.n}`;
        if (msg.t === "op" && msg.op && !held.#sent.has(key)) held.#sent.set(key, msg.op);
        if (msg.t === "op" && held.#hold !== null && msg.op?.t === held.#hold) held.#waiting.push(() => upstream.send(text));
        else upstream.send(text);
      });
      upstream.onMessage((m) => {
        if (held.#deaf) held.#unheard.push(() => socket.send(m));
        else socket.send(m);
      });
    });
    await held.load(url);
    return held;
  }

  async load(url: string): Promise<void> {
    // Each load is a page that had nothing open, whatever the one before left.
    if (this.#loads++ > 0) await opensAnew(this.page);
    await this.page.goto(url);
    await this.page.getByRole("status", { name: "Connected" }).first().waitFor();
  }

  ops(t: string): Op[] {
    return [...this.#sent.values()].filter((op) => op.t === t);
  }

  /** From here on the page's ops of this kind wait. With `deaf` it hears nothing of the room either, as on a slow line. */
  hold(t: string, deaf = false): void {
    this.#hold = t;
    this.#deaf = deaf;
  }

  async waits(): Promise<void> {
    await waitFor(`the page's ${this.#hold} at its socket`, () => this.#waiting.length > 0 || null, 5_000);
  }

  /** The page hears what it missed, and its ops go out. */
  letGo(): void {
    this.#hold = null;
    this.#deaf = false;
    // The room's own order: what it said while the op waited comes before the answer to it.
    for (const go of this.#unheard.splice(0)) go();
    for (const go of this.#waiting.splice(0)) go();
  }
}
