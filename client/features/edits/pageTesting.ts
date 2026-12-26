import type { ClientOp } from "#shared/protocol.ts";
import { createRoomSocket, type RoomSocket, type SocketLike } from "../../state/socket.ts";
import { createRoomStore, SETUP_SAVED, type RoomStore } from "../../state/store.ts";
import { placeOfEdits } from "./device.ts";
import { createKeptEdits, hear, judge, openKept, saveEdit, settleEdit, unsavedOf, type Choice, type EditHost, type KeptEdit, type KeptEdits, type WindowMessage } from "./kept.ts";
import { Device } from "./testing.ts";

/**
 * One window with the page's own store, socket and kept edits, for a test
 * against the whole server (server/rooms/lostText.itest.ts), which gives it
 * the socket to use. That test loads this file by its path, since the
 * server's own type check has no browser. Nothing here runs in the app.
 */

export { Device };

export async function until(what: string, holds: () => boolean, timeoutMs = 10_000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (!holds()) {
    if (Date.now() > end) throw new Error(`never: ${what}`);
    await new Promise((done) => setTimeout(done, 5));
  }
}

export type LiveSocket = SocketLike & { terminate(): void };

export class Page {
  readonly room: RoomStore;
  readonly kept: KeptEdits = createKeptEdits();
  readonly host: EditHost;
  /** The character whose notes it writes. */
  characterId = "";
  readonly #socket: RoomSocket;
  /** No connection while false. */
  #online = true;
  /** The ops kept from going out, and whether they are. */
  #held: (() => void)[] | null = null;
  #ws: LiveSocket | null = null;
  /** The pages open now, of which those on one device reach each other. */
  static readonly #live = new Set<Page>();
  #device: Device | null = null;

  constructor(of: { url: string; roomId: string; connect(url: string): LiveSocket }) {
    this.room = createRoomStore({ roomId: of.roomId, you: null });
    const { store, ui } = this.room;
    this.host = { room: store as unknown as EditHost["room"], actions: this.room, ui };
    this.#socket = createRoomSocket({
      url: of.url,
      room: this.room,
      frame: (run) => setImmediate(run),
      // A dropped connection comes back at once.
      random: () => 0,
      createSocket: (url) => {
        if (!this.#online) throw new Error("no connection");
        const ws = of.connect(url);
        this.#ws = ws;
        const send = ws.send.bind(ws);
        ws.send = (data) => {
          if (this.#held && JSON.parse(data).t === "op") this.#held.push(() => send(data));
          else send(data);
        };
        return ws;
      },
    });
    this.#socket.start();
  }
  async open(device: Device): Promise<this> {
    await until("the room is in", () => (this.room.store.getState().snapshots ?? 0) > 0 && this.room.store.getState().connection === "open");
    this.#device = device;
    Page.#live.add(this);
    this.#takesUp();
    // As the page itself does (Unsaved.tsx UnsavedHost).
    this.room.store.subscribe((now, was) => {
      if (now.snapshots !== was.snapshots) this.#takesUp();
      else if (now.confirmed !== was.confirmed) judge(this.kept, this.host);
    });
    return this;
  }
  #takesUp(): void {
    const { roomId, you } = this.room.store.getState();
    const post = (message: WindowMessage) => {
      for (const page of Page.#live) if (page !== this && page.#device === this.#device) hear(page.kept, page.host, message);
    };
    openKept(this.kept, this.host, { prefix: placeOfEdits(roomId, you!.memberId), storage: this.#device!, post });
  }
  hold(): void {
    this.#held = [];
  }
  letGo(): void {
    const held = this.#held ?? [];
    this.#held = null;
    for (const send of held) send();
  }
  async offline(): Promise<void> {
    this.#online = false;
    this.#ws!.terminate();
    await until("the page knows", () => this.room.store.getState().connection !== "open");
  }
  async online(): Promise<void> {
    this.#online = true;
    await until("it is back", () => this.room.store.getState().connection === "open", 60_000);
  }
  newId(): string {
    return this.room.newId();
  }
  dispatch(op: ClientOp): boolean {
    return this.room.dispatch(op) !== null;
  }
  /** The notes as the window shows them, or null while it does not have the character. */
  notes(): string | null {
    const character = this.room.store.getState().view?.characters[this.characterId];
    return character ? (character.actor.notes ?? "") : null;
  }
  save(mine: string): void {
    saveEdit(this.kept, this.host, { name: "Card notes of Bree", target: { t: "character.update", characterId: this.characterId }, parts: { "actor.notes": { base: this.notes(), mine } } });
  }
  settle(choice: Choice): void {
    settleEdit(this.kept, this.host, this.unsaved()[0]!, choice);
  }
  /** Undo setup, whose history a character's notes are in. */
  async undo(): Promise<void> {
    await until("undo is ready", () => this.room.store.getState().history?.ready === true);
    this.room.activateHistory("undo", { scope: "setup" });
  }
  async settled(): Promise<void> {
    await until("every op is answered", () => this.room.store.getState().pending.length === 0 && [...this.kept.own.values()].every((o) => o.edit.sent === null));
  }
  unsaved(): KeptEdit[] {
    return unsavedOf(this.kept.store.getState().edits);
  }
  /** The toasts on screen, but the one that says where a DM's Undo of any save is. */
  says(): string[] {
    return this.room.store.getState().toasts.flatMap((t) => (t.text === SETUP_SAVED ? [] : [t.text]));
  }
  close(): void {
    Page.#live.delete(this);
    clearTimeout(this.kept.timer);
    this.#socket.dispose();
    this.room.dispose();
  }
}

