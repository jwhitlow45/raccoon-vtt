import type { EditTarget } from "#shared/edits.ts";
import { ID_TIME_REFUSED } from "#shared/ids.ts";
import type { RoomState, Viewer } from "#shared/model.ts";
import { MAX_OP_AGE_MS } from "#shared/pendingOps.ts";
import type { ClientMessage, ClientOp, ServerMessage } from "#shared/protocol.ts";
import { emptyStatBlock } from "#shared/statBlock.ts";
import { DM, actor, apply, character, companionBlock, room, token, trap } from "#shared/testutil.ts";
import { LocalServer } from "../../dev/localServer.ts";
import { createRoomActions } from "../../state/actions.ts";
import { mintedOf } from "../../state/ids.ts";
import { RoomScope } from "../../state/scope.ts";
import { createRoomStore, type RoomStore } from "../../state/store.ts";
import { FakeClock } from "../../state/testing.ts";
import { FORMAT, placeOfEdits } from "./device.ts";
import { askWho, hear, heardRoom, keptEditsSlot, look, openKept, saveEdit, silence, unsavedOf, type EditHost, type KeptEdit, type KeptEdits, type SaveEnd, type SaveHow, type WindowMessage } from "./kept.ts";

/**
 * Test doubles for what a person writes: windows over one room, each with
 * the page's own store, whose ops wait until the test lets them through.
 * Nothing here runs in the app.
 */

export const NOTES: EditTarget = { t: "character.update", characterId: "bree" };
export const TOKEN: EditTarget = { t: "token.update", tokenId: "wolf" };
export const MONSTER: EditTarget = { t: "monster.update", monsterId: "m1" };
export const PAGE: EditTarget = { t: "journal.update", pageId: "crypt" };
export const START = "one\ntwo\nthree";

/** What a browser keeps for all its windows, and the windows themselves. */
export class Device {
  readonly items = new Map<string, string>();
  readonly windows = new Set<Window>();
  full = false;
  /** Run once, as another window's work falls between two of this one's: right after an entry is written, or right before one is taken away. */
  written: (() => void) | null = null;
  removes: (() => void) | null = null;
  get length(): number {
    return this.items.size;
  }
  key(i: number): string | null {
    return [...this.items.keys()][i] ?? null;
  }
  getItem(key: string): string | null {
    return this.items.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    if (this.full) throw new Error("QuotaExceededError");
    this.items.set(key, value);
    const then = this.written;
    this.written = null;
    then?.();
  }
  removeItem(key: string): void {
    const first = this.removes;
    this.removes = null;
    first?.();
    this.items.delete(key);
  }
  /** What a member wrote here, as the device has it: of an edit in several versions the newest. */
  edits(memberId = DM.memberId): KeptEdit[] {
    const prefix = placeOfEdits("r1", memberId) + FORMAT;
    const revision = ([key]: readonly [string, string]) => Number(key.split(".").at(-1)) || 0;
    const all = [...this.items].filter(([key]) => key.startsWith(prefix)).sort((a, b) => revision(a) - revision(b));
    // The mark beside a version whose op the room took is no edit.
    return [...new Map(all.map(([, text]) => JSON.parse(text) as KeptEdit).filter((e) => e.id).map((e) => [e.id, e])).values()];
  }
}

export class Server {
  state: RoomState = room({
    characters: { bree: character("bree", { name: "Bree", ownerIds: ["p1"], actor: actor({ notes: START, dmNotes: START }) }) },
    monsters: { m1: { ...emptyStatBlock(), id: "m1", rev: 1, name: "Dire Wolf", ac: 14, actions: [{ name: "Bite", text: START }] } },
    journal: { crypt: { id: "crypt", rev: 1, title: "The crypt", access: "dm", blocks: [{ id: "block1block1", text: START }, { id: "block2block2", text: "Behind the altar.", secret: { revealed: false } }] } },
    sounds: Object.fromEntries(["Harbor", "Storm", "Tavern"].map((name) => [name.toLowerCase(), { id: name.toLowerCase(), rev: 1, name, assetId: name, ms: 60_000, use: "music" }])),
    playlists: { night: { id: "night", rev: 1, name: "Night", sounds: ["harbor", "storm"], repeat: "all", fade: 5 } },
    companionBlocks: { owl: companionBlock("owl", "bree", { name: "Owl", ac: 11 }) },
    traps: { pit: trap("pit", { rig: { ...trap("pit").rig!, note: START } }) },
    tokens: { wolf: token("wolf", { actor: { inline: actor({}) }, notes: START, ownerIds: ["p1"], sceneId: "s1" }) },
  });
  /** Set, it refuses every op with these words. */
  refuses: string | null = null;
  /** Set, it takes no new thing's id, as one made too long ago. One it refused stays refused. */
  refusesIds = false;
  readonly refusedIds = new Set<string>();
  /** Whether it takes the ids an op brings. */
  takesIds(op: ClientOp): boolean {
    const ids = op.t.endsWith(".create") ? mintedOf(op) : [];
    if (this.refusesIds) for (const id of ids) this.refusedIds.add(id);
    return !ids.some((id) => this.refusedIds.has(id));
  }
  notes(): string | undefined {
    return this.state.characters.bree?.actor.notes;
  }
  /** Someone else writes the card's notes. */
  write(notes: string): void {
    this.change({ t: "character.update", characterId: "bree", patch: { actor: { notes } } });
  }
  change(op: ClientOp): void {
    this.state = apply(this.state, op, DM, ++this.seq);
  }
  /** The last op's number, whoever sent it: the Log names its lines by them. */
  seq = 0;
}

export class Window implements EditHost {
  readonly scope = new RoomScope();
  readonly kept: KeptEdits = this.scope.get(keptEditsSlot);
  readonly ends: SaveEnd[] = [];
  readonly clock = new FakeClock();
  readonly store: RoomStore;
  readonly room: RoomStore["store"] & EditHost["room"];
  readonly actions;
  readonly ui;
  /** The ops on the wire, oldest first. */
  waiting: { n: number; op: ClientOp }[] = [];
  /** What the room said and this page has not heard yet, oldest first. */
  #inbox: ServerMessage[] = [];
  /** Every op that went out, once. */
  readonly sent: ClientOp[] = [];
  /** Suspended by its device: it hears nothing, neither from the room nor from its other windows. */
  frozen = false;
  online = false;
  readonly server: Server;
  readonly device: Device;
  readonly who: Viewer;
  readonly #room: LocalServer;
  #last = 0;
  /** The page's question which of its new things the room has, as the server answers it. */
  #asked: Extract<ClientMessage, { t: "ids" }> | null = null;
  #asksTime = false;
  /** Its hello is out, and what the room answers has not come: it shows what it had, and sends nothing. */
  greeted = false;

  constructor(server: Server, device = new Device(), who: Viewer = DM) {
    [this.server, this.device, this.who] = [server, device, who];
    this.store = createRoomStore({ roomId: "r1", you: who, clock: this.clock });
    this.room = this.store.store as unknown as Window["room"];
    this.actions = createRoomActions(this.store, { sendEph: () => {}, switchScene: () => {} } as never);
    this.ui = this.store.ui;
    this.#room = new LocalServer(server.state, who, "s1");
    this.store.setOutbox({
      send: (message: ClientMessage) => {
        if (message.t === "ids") this.#asked = message;
        if (message.t === "time") this.#asksTime = true;
        if (message.t !== "op") return true;
        this.waiting.push(message as { n: number; op: ClientOp });
        if (message.n > this.#last) this.sent.push(message.op as ClientOp);
        this.#last = Math.max(this.#last, message.n);
        return true;
      },
    } as never);
    device.windows.add(this);
    this.store.store.subscribe((now, was) => heardRoom(this.kept, this, now as never, was as never));
    this.connect();
  }

  // ------------------------------------------------------------ the page (Unsaved.tsx UnsavedHost)

  /** The connection comes, and with it the room as it is by now. */
  connect(): void {
    if (!this.greeted) this.greets();
    this.#greeting();
  }
  greets(): void {
    const { resumeFrom } = this.store.prepareHello();
    this.greeted = true;
    this.#greeting = () => this.#welcomed(resumeFrom);
  }
  #greeting = (): void => {};
  #welcomed(resumeFrom: number): void {
    this.greeted = false;
    this.online = true;
    this.waiting = [];
    this.#room.follow(this.server.state);
    this.store.setConnection("open");
    this.store.applySnapshot(this.#room.hello({ resumeFrom, sceneId: "s1" }));
    if (this.#asked) {
      const { k, ids } = this.#asked;
      const has = (id: string) => (["monsters", "journal", "companionBlocks", "playlists", "savedEncounters"] as const).some((things) => id in (this.server.state[things] ?? {}));
      this.#asked = null;
      this.store.receiveIds({ t: "ids", k, held: ids.filter(has), notHeld: ids.filter((id) => !has(id)), pending: [] });
    }
    this.open();
  }
  open(): void {
    openKept(this.kept, this, { prefix: placeOfEdits("r1", this.who.memberId), storage: this.device as never, post: (message) => this.#post(message) });
  }
  #post(message: WindowMessage): void {
    for (const w of this.device.windows) if (w !== this && !w.frozen && w.who.memberId === this.who.memberId) hear(w.kept, w, message);
  }
  /** The two seconds in which the other windows may answer are over. */
  waited(): void {
    clearTimeout(this.kept.timer);
    silence(this.kept, this);
  }
  look(): void {
    look(this.kept, this);
  }
  /** The person comes back to the page. */
  shows(): void {
    this.look();
    askWho(this.kept, this);
  }
  /** The page goes, by a reload or for good. */
  close(): void {
    this.device.windows.delete(this);
    clearTimeout(this.kept.timer);
    this.store.dispose();
  }
  /** The page is loaded again, on a room it finds as it is by now. */
  reload(): Window {
    this.close();
    const w = new Window(this.server, this.device, this.who);
    w.waited();
    return w;
  }

  // ------------------------------------------------------------ what the person does

  save(mine: string, base = this.shown(), how: SaveHow = {}): void {
    this.saves({ "actor.notes": { base, mine } }, how);
  }
  saves(parts: KeptEdit["parts"], how: SaveHow = {}, target = NOTES, name = "Card notes of Bree"): void {
    saveEdit(this.kept, this, { name, target, parts }, { onEnd: (end) => void this.ends.push(end), ...how });
  }
  shown(): string {
    return this.room.getState().view!.characters.bree!.actor.notes ?? "";
  }

  // ------------------------------------------------------------ the wire

  /** What the others did reaches this window. */
  hear(): void {
    const ev = this.#room.follow(this.server.state);
    if (ev && this.online) this.#inbox.push(ev);
    for (const message of this.#inbox.splice(0)) if (message.t === "ev") this.store.applyEv(message);
    if (this.#asksTime && this.online) this.store.receiveTime(Date.now());
    this.#asksTime = false;
  }
  /** The oldest op reaches the room. Its answer is still on its way. */
  lands(): void {
    const ev = this.#room.follow(this.server.state);
    this.#room.refuses = this.server.refuses ?? (this.server.takesIds(this.waiting[0]!.op) ? null : ID_TIME_REFUSED);
    this.#room.seq = Math.max(this.#room.seq, this.server.seq);
    this.#inbox.push(...(ev ? [ev] : []), ...this.#room.batch([this.waiting.shift()!]));
    this.server.state = this.#room.state;
    this.server.seq = this.#room.seq;
  }
  /** The oldest op reaches the room, and its answer this window. */
  answer(): void {
    this.lands();
    this.hear();
  }
  answerAll(): void {
    while (this.waiting.length > 0) this.answer();
  }
  /** The connection goes, with all that is on its way in either direction. */
  drop(): void {
    this.online = false;
    this.greeted = false;
    this.waiting = [];
    this.#inbox = [];
    this.store.suspend();
    this.store.setConnection("reconnecting");
  }
  /** The connection goes after the op reached the room and before its answer did, and comes back. */
  loseAnswer(): void {
    this.lands();
    this.drop();
    this.connect();
  }
  /** The page has no connection for longer than an op may wait. */
  expire(): void {
    this.away(MAX_OP_AGE_MS + 1);
  }
  /** The page has no connection for this long. */
  away(ms: number): void {
    this.drop();
    this.clock.advance(ms);
  }

  unsaved(): KeptEdit[] {
    return unsavedOf(this.kept.store.getState().edits);
  }
  says(): string[] {
    return this.room.getState().toasts.map((t) => t.text);
  }
}
