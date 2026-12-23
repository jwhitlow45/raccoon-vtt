import type { RoomScope } from "../../state/scope.ts";
import type { RoomView } from "../../state/types.ts";
import type { RoomViewStore } from "../../state/view.ts";
import { announcerSlot } from "../announce/service.ts";
import { joinAwaySlot } from "../encounter/joinAway.ts";
import { nextStepSlot } from "./memory.ts";
import { saysStill, stepOf, toSay, type NextStep, type StepView } from "./nextStep.ts";

/** What the server has taken, as the reader of the player's own copy needs it. */
export const takenOf = (s: Pick<RoomView, "confirmed">) => (s.confirmed as StepView | null | undefined) ?? null;

/**
 * Hands the step to the room's voice, once it has stood. The voice waits a
 * moment more for other news (announce/service.ts), so the words are read
 * again as it says them: the DM may have placed the token, or a panel or
 * another notice taken the box away. The step counts as said only once the
 * voice said it, so one that never came to words is offered again when the
 * box next shows.
 */
export function sayStep(scope: RoomScope, room: Pick<RoomViewStore, "getState">): void {
  const memory = scope.get(nextStepSlot);
  const announcer = scope.get(announcerSlot);
  const taken = (): NextStep | null => {
    const s = room.getState();
    return stepOf({ view: takenOf(s), you: s.you, sceneId: s.sceneId }, false, { dismissed: memory.store.getState().dismissed, away: scope.get(joinAwaySlot).getState().away });
  };
  const say = toSay(memory.voice, memory.drawn, taken());
  if (!say) return;
  memory.voice = { ...memory.voice, offers: memory.voice.offers + 1 };
  let words: string | null = null;
  const read = () => (words = saysStill(say.id, memory.drawn, taken()));
  // One offer at a time is listened for, so those that never came to words leave nothing behind.
  memory.stop();
  const stop = announcer.listen("room", ({ text }) => {
    if (words === null || !text.includes(words)) return;
    stop();
    memory.voice = { ...memory.voice, said: say.id };
  });
  memory.stop = stop;
  announcer.say([{ key: say.key, text: say.words, channel: "room", kind: "notice", read }]);
}
