import type { ReactElement, ReactNode } from "react";
import { mock } from "node:test";
import { page, PageEvent, place, pointer, press, settled, type PageElement, type PageInput } from "../../components/testing/dom.ts";
import type { LifeState } from "#shared/model.ts";
import type { ClientOp, HpChange, Op } from "#shared/protocol.ts";
import { DM, actor, room, token } from "#shared/testutil.ts";
import { LocalServer } from "../../dev/localServer.ts";
import { trackNumberEntry } from "../../lib/numberEntry.ts";
import { createRoomStore } from "../../state/store.ts";
import { applyTestHistory, FakeClock } from "../../state/testing.ts";

const { createElement, Fragment, useRef, useState } = await import("react");
const { createRoot } = await import("react-dom/client");
const { RoomProvider, useRoomView } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { announcerSlot } = await import("../announce/service.ts");
const { actorOf } = await import("../combat/logic.ts");
const { HpSection } = await import("./HpSection.tsx");
const { useSheetDialog } = await import("../../lib/modalDialog.ts");
const { useEscape } = await import("../../pages/RoomChrome.tsx");

const TARGET = { tokenId: "ogre" };
/** Another creature, whose section a page may draw in the ogre's place. */
const TROLL = { tokenId: "troll" };

/** The room's own Escape, which a step open in the section goes through. */
function RoomEscape(): null {
  useEscape(false, () => {}, false, () => {});
  return null;
}

/** A sheet over the whole screen, as a phone held sideways draws a panel, that takes the section with it as it closes. */
function FullSheet(props: { shown: boolean; onClose(): void; children?: ReactNode }): ReactElement {
  const box = useRef<HTMLDialogElement>(null);
  useSheetDialog(box, { shown: props.shown, modal: true, onCancel: props.onClose });
  return createElement("dialog", { ref: box }, props.children);
}

// The fields scroll into view as they open, and the test page lays nothing out.
globalThis.getComputedStyle ??= (() => ({ overflowY: "visible" })) as never;

/** Entering a number selects it, as in the app. */
trackNumberEntry(page as never, globalThis.window as never);

/**
 * An ogre's Hit Points section on the test page (components/testing/dom.ts),
 * over the real store and a stand-in for the server, beside a field and a
 * button of another panel. What the page sends reaches the server only at
 * `deliver`, so a change from elsewhere can come first. The ogre is selected
 * with its bar open, so an Escape nothing nearer uses lets go of it. In a
 * `sheet` the section goes as the sheet closes. In a `band` the numbers and
 * the entry stand in the panel's quick band, not in the section, once the
 * ogre has HP and its one field is done with (QuickBand.tsx useBandWaits).
 */
export async function ogre(hp: { cur: number; max: number }, life: LifeState = "alive", where: "panel" | "sheet" | "band" = "panel") {
  const server = new LocalServer(room({
    tokens: {
      ogre: token("ogre", { kind: "monster", name: "Ogre", actor: { inline: actor({ hp: { ...hp, temp: 0 }, life }) } }),
      troll: token("troll", { kind: "monster", name: "Troll", actor: { inline: actor({ hp: { cur: 10, max: 10, temp: 0 } }) } }),
    },
  }), DM, "s1");
  const store = createRoomStore({ roomId: "R1", you: DM, clock: new FakeClock(), random: () => 0.5, clientId: "c1" });
  /** Each HP change sent for the ogre, in order. Nothing else is ever sent from here. */
  const sent: HpChange[] = [];
  const sentToTroll: HpChange[] = [];
  let waiting: { n: number; op: ClientOp }[] = [];
  store.setOutbox({
    send: (m) => {
      if (m.t !== "op") return true;
      const op = m.op as ClientOp;
      if (op.t !== "actor.hp") throw new Error(`the section sent ${op.t}`);
      ("tokenId" in op.target && op.target.tokenId === "troll" ? sentToTroll : sent).push(op.change);
      waiting.push({ n: m.n, op });
      return true;
    },
  });
  const hello = store.prepareHello();
  store.setConnection("open");
  store.applySnapshot(server.hello({ resumeFrom: hello.resumeFrom, sceneId: "s1" }));
  applyTestHistory(store, hello.resumeFrom - 1);

  const scope = new RoomScope();
  const said: string[] = [];
  scope.get(announcerSlot).listen("room", (s) => said.push(s.text));

  const outside = place();
  const other = page.createElement("textarea") as PageInput;
  const elsewhere = page.createElement("button");
  outside.root.appendChild(other);
  outside.root.appendChild(elsewhere);
  // Where Escape in that panel's field puts focus.
  elsewhere.setAttribute("id", "elsewhere");
  outside.root.setAttribute("data-focus-home", "elsewhere");
  const at = place();
  const root = createRoot(at.root as never);
  const Drawn = ({ target = TARGET }: { target?: typeof TARGET }) => {
    const creature = useRoomView((s) => (s.view ? actorOf(s.view, target) : undefined));
    const [waits, onLone] = useState(false);
    const rest = where === "band" && !waits && (creature?.hp?.max ?? 0) > 0;
    return createElement("div", { "data-block-header-host": "" }, createElement(HpSection, { actor: creature, hpVisibility: "exact", target, access: { full: true, hp: "all", deathSaves: true, life: true }, name: "Ogre", rest, onLone }));
  };
  store.ui.select("ogre", { opens: true });
  const draw = (child: ReactElement | null, shown = true) =>
    root.render(
      createElement(RoomProvider, {
        store: store.store,
        actions: store as never,
        ui: store.ui,
        children: createElement(RoomScopeProvider, {
          scope,
          children: createElement(Fragment, null, createElement(RoomEscape), child && where === "sheet" ? createElement(FullSheet, { shown, onClose: () => draw(null) }, child) : child),
        }),
      }),
    );
  draw(createElement(Drawn));
  await settled();
  /** The fields stand behind the pencil once there is HP. A creature with none has its Max HP in view. Opened with a screen reader's click, since a press would still be under way while a test holds the timers. */
  const openFields = async () => {
    const pencil = at.root.querySelector('button[aria-label="Edit Max HP and Temp HP"]');
    if (pencil && !at.root.querySelector('input[aria-label="Max HP"]')) {
      pencil.dispatchEvent(new PageEvent("click", { detail: 0, button: 0 }));
      await settled();
    }
  };
  await openFields();

  const deliver = async () => {
    const ops = waiting;
    waiting = [];
    for (const msg of server.batch(ops)) if (msg.t === "ev") store.applyEv(msg);
    await settled();
  };
  const row = (): PageElement | null => at.root.querySelectorAll('[role="group"]').find((el) => /^Max HP \d+$/.test(el.getAttribute("aria-label") ?? "")) ?? null;
  return {
    sent,
    sentToTroll,
    said,
    other,
    elsewhere,
    deliver,
    row,
    /** The one Max HP field drawn now. */
    field: () => at.root.querySelector('input[aria-label="Max HP"]') as PageInput,
    words: () => row()?.querySelector("p") ?? null,
    /** What the section says of its HP while it draws the lone field. */
    note: () => at.root.querySelectorAll("p").find((el) => /^(No HP|HP is)/.test(el.textContent))?.textContent ?? null,
    button: (name: "Fill" | "Keep" | "Cancel") => row()?.querySelectorAll("button").find((el) => el.textContent.startsWith(name)) ?? null,
    /** The creature as this device shows it. */
    now: () => {
      const a = actorOf(store.store.getState().view!, TARGET)!;
      return { cur: a.hp!.cur, max: a.hp!.max, life: a.life };
    },
    /** Someone else's change. */
    async remote(op: Op): Promise<void> {
      const ev = server.external(op, DM);
      if (ev) store.applyEv(ev);
      await settled();
    },
    remoteHp(change: HpChange): Promise<void> {
      return this.remote({ t: "actor.hp", target: TARGET, change } as Op);
    },
    remoteLife(next: LifeState): Promise<void> {
      return this.remote({ t: "actor.life", target: TARGET, life: next } as Op);
    },
    selected: () => store.store.getState().local.selectedId !== null,
    /** Whether the section is drawn, which in a sheet is whether the sheet is still there. */
    drawn: () => at.root.querySelector('input[aria-label="Max HP"]') !== null,
    /** The sheet is put away with the section kept, as Hide does. */
    async hide(): Promise<void> {
      draw(createElement(Drawn), false);
      await settled();
    },
    /** The section goes, as with a fold or another token selected, and the rest of the page stays. */
    async takeAway(): Promise<void> {
      draw(null);
      await settled();
    },
    async bringBack(): Promise<void> {
      draw(createElement(Drawn));
      await settled();
      await openFields();
    },
    /** The same section goes on for the troll. The token panel and a character's page draw a new one for each creature, and the choice holds without that. */
    async showTroll(): Promise<void> {
      draw(createElement(Drawn, { target: TROLL }));
      await settled();
    },
    async leave(): Promise<void> {
      root.unmount();
      await settled();
      scope.dispose();
      at.remove();
      outside.remove();
    },
  };
}

export type Ogre = Awaited<ReturnType<typeof ogre>>;

/** Types a number over the one in Max HP and leaves it with `by`. */
export async function ask(m: Ogre, max: number, by: "Enter" | "Tab" = "Enter"): Promise<void> {
  m.field().focus();
  await settled();
  for (const digit of String(max)) await press(digit);
  await press(by);
}

/**
 * The next `ms` of the page's timers, whatever the machine is busy with:
 * the wait for a press's click and the voice's. The test holds the timers
 * still (node's mock of setTimeout).
 */
export async function wait(ms: number): Promise<void> {
  mock.timers.tick(ms);
  await settled();
}

/** A press on `on`, and the task after its click, in which the question it leaves the field with is drawn. */
export async function tap(on: PageElement, options?: Parameters<typeof pointer>[1]): Promise<void> {
  await pointer(on, options);
  await wait(0);
}
