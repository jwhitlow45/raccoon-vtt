import { DismissalsSync, type LockLike, type StorageLike } from "./dismissals.ts";

/*
 * One device's local storage shared by several tabs, Web Locks the test
 * grants in the order it picks, and the storage events a browser queues
 * for every other tab, which the test delivers when it picks.
 */

export type Mode = "ok" | "throws" | "full";

export class Device {
  readonly data = new Map<string, string>();
  mode: Mode = "ok";
  /** A write longer than this is refused as full, when set. */
  capacity: number | null = null;
  readonly tabs: Tab[] = [];
  readonly #waiting: { tab: Tab; page: object; run: () => void; done: () => void }[] = [];

  storageFor(writer: Tab): StorageLike {
    return {
      getItem: (key) => {
        if (this.mode === "throws") throw new Error("storage refused");
        return this.data.get(key) ?? null;
      },
      setItem: (key, value) => {
        if (this.mode !== "ok" || (this.capacity !== null && value.length > this.capacity)) throw new Error("storage full");
        writer.writes++;
        const old = this.data.get(key);
        this.data.set(key, value);
        // A browser tells every other tab of the origin, and only of a change.
        if (old !== value) for (const t of this.tabs) if (t !== writer && t.open) t.events++;
      },
    };
  }

  locksFor(tab: Tab, page: object): LockLike {
    return {
      request: (_name, run) => {
        tab.requests++;
        return new Promise<void>((done) => this.#waiting.push({ tab, page, run, done }));
      },
    };
  }

  /** A page that went away never gets the locks it asked for. */
  abandon(page: object): void {
    for (let i = this.#waiting.length - 1; i >= 0; i--) if (this.#waiting[i]!.page === page) this.#waiting.splice(i, 1);
  }

  /** Lock requests not yet granted. */
  get waiting(): number {
    return this.#waiting.length;
  }

  /** Grants the `i`th waiting lock request (taken modulo how many wait), runs its holder's work and releases it. */
  grant(i = 0): Tab | null {
    if (this.#waiting.length === 0) return null;
    const [next] = this.#waiting.splice(i % this.#waiting.length, 1);
    if (!next) return null;
    next.run();
    next.done();
    return next.tab;
  }

  /** Grants every waiting request and delivers every queued event, until nothing is left. */
  settle(): void {
    for (let guard = 0; guard < 1000 && (this.waiting > 0 || this.tabs.some((t) => t.open && t.events > 0)); guard++) {
      if (this.waiting > 0) this.grant();
      for (const t of this.tabs) t.deliver();
    }
  }
}

export class Tab {
  sync: DismissalsSync;
  open = true;
  /** Storage events queued for this tab. */
  events = 0;
  writes = 0;
  requests = 0;
  #page: object = {};
  readonly device: Device;
  readonly room: string;
  member: string;
  readonly locks: boolean;

  constructor(device: Device, opts: { room?: string; member?: string; locks?: boolean } = {}) {
    this.device = device;
    this.room = opts.room ?? "ROOM2345";
    this.member = opts.member ?? "m1";
    this.locks = opts.locks ?? true;
    device.tabs.push(this);
    this.sync = this.#make();
  }

  #make(): DismissalsSync {
    this.device.abandon(this.#page);
    this.#page = {};
    return new DismissalsSync({ room: this.room, member: this.member, storage: this.device.storageFor(this), locks: this.locks ? this.device.locksFor(this, this.#page) : null, now: () => 1 });
  }

  /** A reload: a new page reads what is stored, and this page's waiting writes are lost with it. */
  reload(member = this.member): void {
    this.member = member;
    this.events = 0;
    this.sync = this.#make();
  }

  close(): void {
    this.open = false;
    this.events = 0;
    this.device.abandon(this.#page);
  }

  /** Delivers this tab's queued storage events, one at a time. */
  deliver(): void {
    while (this.open && this.events > 0) {
      this.events--;
      this.sync.heard();
    }
  }
}
