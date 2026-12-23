import type { RoomState, Viewer } from "#shared/model.ts";
import { projectState } from "#shared/project.ts";
import { FakeClock } from "../../state/testing.ts";
import { withAcknowledged } from "./lifeAcks.ts";
import type { ShownCard, View } from "./readers.ts";
import { Announcer, SETTLE_MS, TOGETHER_MS } from "./service.ts";
import { createHostReader } from "./host.ts";

/**
 * One device's announcer, fed projected states as the room store would
 * commit them: `snapshot` as a snapshot, `ev` as an `ev`. What it says
 * lands in `room`, `alert` and `toasts`.
 */
export class Device {
  readonly clock = new FakeClock();
  readonly announcer = new Announcer(this.clock);
  readonly room: string[] = [];
  readonly alert: string[] = [];
  readonly toasts: string[] = [];
  shown: ShownCard[] = [];
  previewing = false;
  sayMoves = true;
  ended = false;
  keys: string[] = [];
  sceneId: string | null = "s1";
  #read: ReturnType<typeof createHostReader>;
  #snapshots = 0;
  #seq = 0;
  #evs = 0;
  #last: RoomState | null = null;
  #ownCorrectionSeqs: readonly number[] = [];

  readonly viewer: Viewer;

  constructor(viewer: Viewer) {
    this.viewer = viewer;
    this.announcer.listen("room", (s) => this.room.push(s.text));
    this.announcer.listen("alert", (s) => this.alert.push(s.text));
    this.#read = createHostReader({
      announcer: this.announcer,
      previewing: () => this.previewing,
      sayMoves: () => this.sayMoves,
      shownCards: () => this.shown,
      ownNames: () => new Map(),
      acks: { load: () => {}, keys: () => this.keys },
      notify: (text) => this.toasts.push(text),
    });
  }

  view(state: RoomState): View {
    return projectState(state, this.viewer, { sceneId: this.viewer.role === "dm" ? this.sceneId : null }) as unknown as View;
  }

  snapshot(state: RoomState): void {
    this.#snapshots++;
    this.#push(state);
  }

  ev(state: RoomState, ownCorrectionSeqs: readonly number[] = []): void {
    this.#evs++;
    this.#ownCorrectionSeqs = ownCorrectionSeqs;
    this.#push(state);
  }

  /** The store committing something other than state, such as the preview opening or the setting changing. */
  poke(): void {
    if (this.#last) this.#push(this.#last, false);
  }

  ok(card: string, mark: string): void {
    this.keys = withAcknowledged(this.keys, card, mark);
  }

  /** Past the wait in which the room's news of one moment gathers, so what the last commit brought is said. */
  moment(): void {
    this.clock.advance(TOGETHER_MS);
  }

  settle(): void {
    this.clock.advance(SETTLE_MS + TOGETHER_MS);
  }

  #view: View | null = null;

  #push(state: RoomState, fresh = true): void {
    if (fresh) this.#view = this.view(state);
    this.#last = state;
    this.#seq = Math.max(this.#seq, ...state.log.map((line) => Number(line.id.split(":")[0])));
    const view = this.#view!;
    this.#read({
      view,
      confirmed: view as never,
      you: this.viewer,
      sceneId: this.viewer.role === "player" ? (view.meta.view?.blackout ? null : view.meta.playerSceneId) : this.sceneId,
      projectedSceneId: this.viewer.role === "player" ? view.meta.playerSceneId : this.sceneId,
      seq: this.#seq,
      snapshots: this.#snapshots,
      roomId: "r1",
      ended: this.ended ? {} : null,
      lastEv: { n: this.#evs, ownCorrectionSeqs: this.#ownCorrectionSeqs },
    });
  }
}
