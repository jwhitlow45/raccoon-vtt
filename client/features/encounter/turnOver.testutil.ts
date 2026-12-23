import type { EvMessage, FedPage, SnapshotMessage } from "#server/rooms/fanoutTesting.ts";
import type { Viewer } from "#shared/model.ts";
import { createRoomStore, type RoomStore } from "../../state/store.ts";
import { FakeClock, FakeOutbox } from "../../state/testing.ts";
import { watchTurnOver } from "./turnOver.ts";

/**
 * A page open on a room, for the tests of "Morgan's turn is over."
 * (turnOver.ts). Its store is the app's own, fed by the server's own
 * snapshot and fan-out (server/rooms/fanoutTesting.ts), which the tests
 * import themselves: no client file but a test may load server code.
 */
export class Page implements FedPage {
  readonly who: Viewer;
  readonly room: RoomStore;
  /** Every notice this page was given, in order. */
  notices: string[] = [];
  #stop: () => void = () => undefined;

  constructor(who: Viewer) {
    this.who = who;
    this.room = createRoomStore({ roomId: "TURNS000", you: who, clock: new FakeClock(), random: () => 0.5, clientId: `c-${who.memberId}` });
    this.room.setOutbox(new FakeOutbox());
    this.watch();
  }

  /** The notices standing on the page now. */
  get standing(): string[] {
    return this.room.store.getState().toasts.map((t) => t.text);
  }

  get acting(): string | null {
    return this.room.store.getState().confirmed?.encounter?.activeEntryId ?? null;
  }

  watch(): void {
    this.#stop = watchTurnOver(this.room.store, {
      notify: (text, tone) => {
        this.notices.push(text);
        this.room.ui.notify(text, tone);
      },
      dismissToast: (id) => this.room.ui.dismissToast(id),
    });
  }

  /** As FightWatch leaves the screen, such as behind the pause screen. */
  unwatch(): void {
    this.#stop();
  }

  snapshot(message: SnapshotMessage): void {
    this.room.setConnection("open");
    this.room.applySnapshot(message);
  }

  ev(message: EvMessage): void {
    this.room.applyEv(message);
  }
}
