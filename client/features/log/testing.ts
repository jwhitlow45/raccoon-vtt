import type { LogEntry, Member, RoomState } from "#shared/model.ts";
import type { Op } from "#shared/protocol.ts";
import { member, room } from "#shared/testutil.ts";
import { LocalServer } from "../../dev/localServer.ts";
import { RoomScope } from "../../state/scope.ts";
import { createRoomStore } from "../../state/store.ts";
import { applyTestHistory, FakeClock, FakeOutbox } from "../../state/testing.ts";
import type { ToastAction } from "../../state/types.ts";
import { addressed, chatComposerSlot, compose, layerKey, topLayer, typed, waiting, type ComposerState } from "./composer.ts";
import { editing, saveEdit, type SaveHost } from "./editSession.ts";
import { sendChat, type SendHost } from "./send.ts";

/*
 * Chat against the real store and the room's own rules, with the answer
 * held back as a slow or missing connection holds it.
 */

/** A member under a name of their own. */
export const person = (id: string, name: string, kind: Member["kind"]): Member => ({ ...member(id, kind), name });

/** The device of Pat, a player beside Lee, with the DMs Morgan and Jake, on a room that begins with `log`. */
export function pats(log: LogEntry[] = []) {
  const state: RoomState = room({ log, members: { morgan: person("morgan", "Morgan", "dm"), jake: person("jake", "Jake", "dm"), pat: person("pat", "Pat", "player"), lee: person("lee", "Lee", "player") } });
  const server = new LocalServer(state, { memberId: "pat", role: "player" });
  const clock = new FakeClock();
  const outbox = new FakeOutbox();
  const store = createRoomStore({ roomId: "R1", you: { memberId: "pat", role: "player" }, clock, random: () => 0.5, clientId: "c1" });
  store.setOutbox(outbox);
  const connect = () => {
    store.suspend();
    const hello = store.prepareHello();
    store.setConnection("open");
    store.applySnapshot(server.hello({ resumeFrom: hello.resumeFrom }));
    applyTestHistory(store, hello.resumeFrom - 1);
  };
  connect();
  outbox.sent = [];
  /** The ops sent since the last call. */
  const wire = () => {
    const ops = outbox.sent.flatMap((m) => (m.t === "op" ? [{ n: m.n, op: m.op }] : []));
    outbox.sent = [];
    return ops;
  };
  const scope = new RoomScope();
  const slot = scope.get(chatComposerSlot);
  const toasts: { text: string; action?: ToastAction }[] = [];
  let me = "pat";
  const opened: string[] = [];
  const notify = (text: string, action?: ToastAction) => void toasts.push({ text, ...(action ? { action } : {}) });
  const host: SendHost = {
    slot,
    now: () => {
      const s = store.store.getState();
      return { me, members: s.view!.members, log: s.confirmed!.log as LogEntry[], seq: s.seq };
    },
    dispatch: (op, opts) => store.dispatch(op, opts),
    notify,
    openChat: (id) => void opened.push(id),
  };
  const editHost: SaveHost = {
    slot,
    now: () => ({ me, log: logNow(), online: store.store.getState().connection === "open" }),
    dispatch: host.dispatch,
    notify,
    openChat: host.openChat,
  };
  /** Pat's log as the server last had it. */
  const logNow = () => (store.store.getState().confirmed ?? store.store.getState().view)!.log as LogEntry[];
  const change = (f: (s: ComposerState) => ComposerState) => compose(slot, "pat", f);
  return {
    server,
    wire,
    /** What Pat's page shows, a message on its way included. */
    view: () => store.store.getState().view!.log as LogEntry[],
    toasts,
    opened,
    store,
    show: (shown: boolean) => slot.setState({ shown }),
    change,
    type: (text: string) => change((s) => typed(s, layerKey(topLayer(s)), text)),
    to: (key: string) => change((s) => addressed(s, layerKey(topLayer(s)), key, store.store.getState().view!.members)),
    send: () => sendChat(host, "pat"),
    log: logNow,
    seq: () => store.store.getState().seq,
    /** Edit on the message `id`. */
    edit: (id: string) => change((s) => editing(s, logNow().find((l) => l.id === id)!, logNow())),
    save: () => saveEdit(editHost, "pat"),
    slot,
    scope,
    offline: () => store.setConnection("reconnecting"),
    /** Another member's op, or one of Pat's own from a second device. */
    other(op: Op, who = "pat") {
      const ev = server.external(op, { memberId: who, role: server.state.members[who]!.kind === "dm" ? "dm" : "player" });
      if (ev) store.applyEv(ev);
    },
    top: () => topLayer(slot.getState().composer),
    waiting: () => waiting(slot.getState().composer).map((l) => l.text),
    leaves(id: string) {
      const { [id]: _gone, ...members } = server.state.members;
      server.state = { ...server.state, members };
    },
    /** What was sent reaches the room, and its answer comes back. */
    arrive() {
      for (const msg of server.batch(wire())) if (msg.t === "ev") store.applyEv(msg);
    },
    /** It reaches the room, and the connection drops before the answer. */
    arriveUnanswered: () => void server.batch(wire()),
    /** It reaches the room, which has some other reason not to take it. */
    refuses: (message: string) => store.applyEv({ t: "ev", seq: store.store.getState().seq, changes: [], rejects: wire().map(({ n }) => ({ n, code: "quota", message })) }),
    connect,
    later: (ms: number) => clock.advance(ms),
    becomes: (id: string) => (me = id),
  };
}
