import { createStore } from "zustand/vanilla";
import type { EditTarget } from "#shared/edits.ts";
import { uuidv7 } from "#shared/ids.ts";
import type { RoomState, Viewer } from "#shared/model.ts";
import { canApply } from "#shared/permissions.ts";
import { clientOpSchema, type ClientOp } from "#shared/protocol.ts";
import { emptyStatBlock } from "#shared/statBlock.ts";
import { DM, actor, apply, character, companionBlock, room, token, trap } from "#shared/testutil.ts";
import { RoomScope } from "../../state/scope.ts";
import { refusalText } from "../../state/store.ts";
import type { OnAnswer, Toast, ToastAction } from "../../state/types.ts";
import { keyOfEdits } from "./device.ts";
import { keptEditsSlot, openKept, saveEdit, unsavedOf, type EditHost, type KeptEdits, type SaveEnd } from "./kept.ts";

/**
 * Test doubles for what a person writes: windows over one room, whose ops
 * wait until the test lets them through. Nothing here runs in the app.
 */

export const NOTES: EditTarget = { t: "character.update", characterId: "bree" };
export const TOKEN: EditTarget = { t: "token.update", tokenId: "wolf" };
export const MONSTER: EditTarget = { t: "monster.update", monsterId: "m1" };
export const PAGE: EditTarget = { t: "journal.update", pageId: "crypt" };
export const START = "one\ntwo\nthree";

/** Where the DM's windows keep what they wrote. */
export const KEY = keyOfEdits("r1", DM.memberId);

/** What a browser keeps for all its windows. */
export class Device {
  get length(): number {
    return this.items.size;
  }
  key(i: number): string | null {
    return [...this.items.keys()][i] ?? null;
  }
  readonly items = new Map<string, string>();
  full = false;
  getItem(key: string): string | null {
    return this.items.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    if (this.full) throw new Error("QuotaExceededError");
    this.items.set(key, value);
  }
  removeItem(key: string): void {
    this.items.delete(key);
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
  notes(): string | undefined {
    return this.state.characters.bree?.actor.notes;
  }
  /** Someone else writes the card's notes. */
  write(notes: string): void {
    this.change({ t: "character.update", characterId: "bree", patch: { actor: { notes } } });
  }
  change(op: ClientOp): void {
    this.state = apply(this.state, op);
  }
}

type Shown = { roomId: string; you: Viewer; sceneId: string; connection: "open"; snapshots: number; local: { selectedIds: string[]; multi: false }; confirmed: RoomState; view: RoomState; toasts: Toast[] };

const CAN = { canUseAsset: () => true };

export class Window implements EditHost {
  readonly scope = new RoomScope();
  readonly kept: KeptEdits = this.scope.get(keptEditsSlot);
  readonly ends: SaveEnd[] = [];
  readonly server: Server;
  readonly device: Device;
  readonly who: Viewer;
  waiting: { op: ClientOp; onAnswer: OnAnswer | undefined }[] = [];
  /** Whether the view shows an op ahead of its answer. */
  predicts = true;
  /** Every op that went out. */
  readonly sent: ClientOp[] = [];
  readonly room;
  #n = 0;

  constructor(server: Server, device = new Device(), who: Viewer = DM) {
    [this.server, this.device, this.who] = [server, device, who];
    const { state } = server;
    this.room = createStore<Shown>(() => ({ roomId: "r1", you: who, sceneId: "s1", connection: "open", snapshots: 1, local: { selectedIds: [], multi: false }, confirmed: state, view: state, toasts: [] }));
    this.open();
  }
  open(): void {
    openKept(this.kept, this, { key: keyOfEdits("r1", this.who.memberId), storage: this.device });
  }
  #show(confirmed = this.room.getState().confirmed): void {
    this.room.setState({ confirmed, view: this.predicts ? this.waiting.reduce((at, { op }) => apply(at, op, this.who), confirmed) : confirmed });
  }

  readonly actions = {
    newId: () => uuidv7(),
    dispatch: (op: unknown, opts?: { onAnswer?: OnAnswer }) => {
      const parsed = clientOpSchema.safeParse(op);
      if (!parsed.success) return null;
      this.waiting.push({ op: parsed.data, onAnswer: opts?.onAnswer });
      this.sent.push(parsed.data);
      this.#show();
      return ++this.#n;
    },
  } as EditHost["actions"];
  readonly ui = {
    notify: (text: string, tone: Toast["tone"] = "info", _die?: unknown, action?: ToastAction) => this.room.setState((s) => ({ toasts: [...s.toasts, { id: ++this.#n, text, tone, ...(action ? { action } : {}) }] })),
    dismissToast: (id: number) => this.room.setState((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
    holdReload: () => {},
  } as EditHost["ui"];

  save(mine: string, base = this.shown(), target = NOTES, part = "actor.notes"): void {
    saveEdit(this.kept, this, { name: "Card notes of Bree", target, parts: { [part]: { base, mine } } }, (end) => void this.ends.push(end));
  }
  shown(): string {
    return this.room.getState().view.characters.bree!.actor.notes ?? "";
  }
  /** What the others did reaches this window. */
  hear(): void {
    this.#show(this.server.state);
  }
  /** The oldest op reaches the room, and its answer this window. */
  answer(): void {
    const { op, onAnswer } = this.waiting.shift()!;
    const { server } = this;
    let may = server.refuses === null ? canApply(op, this.who, server.state, CAN) : { ok: false as const, code: "invalid" as const, message: server.refuses };
    if (may.ok && op.t === "character.update" && !server.state.characters[op.characterId]) may = { ok: false, code: "gone", message: "character is not here" };
    if (may.ok) server.state = apply(server.state, op, this.who);
    this.hear();
    if (may.ok) onAnswer?.("taken");
    else onAnswer?.("refused", { code: may.code, message: may.message, text: refusalText(may.code, may.message) });
  }
  answerAll(): void {
    while (this.waiting.length > 0) this.answer();
  }
  /** The connection goes after the op reached the room and before its answer did. */
  loseAnswer(): void {
    const { op, onAnswer } = this.waiting.shift()!;
    if (canApply(op, this.who, this.server.state, CAN).ok) this.server.state = apply(this.server.state, op, this.who);
    this.hear();
    onAnswer?.("unknown", undefined, "snapshot");
  }
  unsaved() {
    return unsavedOf(this.kept.store.getState().edits);
  }
  says(): string[] {
    return this.room.getState().toasts.map((t) => t.text);
  }
}
