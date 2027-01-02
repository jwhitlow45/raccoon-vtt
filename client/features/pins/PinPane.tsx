import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { JournalPage, Member, Pin } from "#shared/model.ts";
import { PIN_CHANGED, pinDone } from "#shared/pinReaders.ts";
import { MAX_NAME } from "#shared/protocol.ts";
import { Held } from "../../components/Held.tsx";
import { useHeldForm } from "../../components/heldForms.ts";
import { ActionRow, ChooseLong, Foot, Go, Main, Remove, TickBox, TypeAlone } from "../../components/kinds/index.ts";
import { Loading } from "../../components/Loading.tsx";
import { Help, Note } from "../../components/Panel.tsx";
import { PaneHeader } from "../../components/SheetHeader.tsx";
import { Swatches } from "../../components/Swatches.tsx";
import { useAnswersOnceRead } from "../../components/useAnswers.ts";
import { SAVED_VALUE_ATTR, useUnsavedInput, type SheetControls } from "../../lib/sheetSwipe.ts";
import type { Camera, Insets, Size } from "../../lib/camera.ts";
import { isCoarsePointer } from "../../lib/device.ts";
import { MEMBER_COLORS, theme } from "../../lib/theme.ts";
import { useRoomScope } from "../../state/scope.ts";
import { useRoomActions, useRoomStore, useRoomUi, useRoomView } from "../../state/view.ts";
import { mapThingStops } from "../tokens/formStops.ts";
import { placementSlot } from "../tokens/placement.ts";
import { MapPane } from "../builder/MapPane.tsx";
import { accessText, groupPages } from "../journal/draft.ts";
import { journalSlot } from "../journal/store.ts";
import { pendingCloseText } from "../edits/news.ts";
import { closedAnswerText, editDraft, saveAnswered, saveNotSent, saveSent, saveState } from "../journal/pendingSave.ts";
import { askPin, changePin, crossedPin, followPin, pinAsked, pinAudience, pinCommit, pinEditOf, pinQuestion, pinSaveAnswer, pinScreenBox, withDmOnly, withPage, playersAwayFrom, type PinAsked, type PinDraft, type PinEdit, type PinView } from "./rules.ts";

const EMPTY_PAGES: Record<string, JournalPage> = {};
const EMPTY_MEMBERS: Record<string, Member> = {};

/**
 * A map pin's pane (docs/design/design-v1-dm-tools.md 3.8), for the DM: its label,
 * its linked page, its color, DM only, and a line that says who will see
 * it. It hangs beside the pin on a wide screen and is a bottom sheet on a
 * phone, as a label's pane is (builder/LabelPane.tsx).
 *
 * Edits apply on Done as one `pin.put`, so one step to undo. It names the
 * fields changed and what the pane showed, so the room keeps another DM's
 * change to the rest, and refuses the save where players would read a pin
 * that changed on the way (shared/pinReaders.ts). Changing the
 * link away from a page that is not for every player turns DM only on in
 * the same save (rules.ts withPage), so a pin never reaches more people than
 * before without the DM's say.
 */
export default function PinPane(props: { pin: Pin; camera: Camera; viewport: Size; insets: Insets; shown?: PinView; onClose(): void }) {
  const { pin, onClose } = props;
  // Escape, Back and a swipe close the way × does, through the editor's own close, which knows whether Done is still pending and says so (W5-ASTRA-07).
  const dismissRef = useRef(onClose);
  return (
    <MapPane name="Edit pin" thing={pin} at={pin} box={pinScreenBox(pin, props.camera, props.shown)} viewport={props.viewport} insets={props.insets} onClose={() => dismissRef.current()}>
      {(sheet, controls) => <PinEditor key={pin.id} pin={pin} onClose={onClose} dismissRef={dismissRef} sheet={sheet} controls={controls} />}
    </MapPane>
  );
}

export function PinEditor(props: { pin: Pin; onClose(): void; dismissRef: { current: () => void }; sheet: boolean; controls?: SheetControls | null }) {
  const { pin } = props;
  const actions = useRoomActions();
  const ui = useRoomUi();
  const room = useRoomStore();
  const scope = useRoomScope();
  const pages = useRoomView((s) => s.view?.journal ?? EMPTY_PAGES);
  const members = useRoomView((s) => s.view?.members ?? EMPTY_MEMBERS);
  const playersAway = useRoomView((s) => (s.view ? playersAwayFrom(s.view, pin.sceneId) : null));
  const fog = useRoomView((s) => s.view?.scenes[pin.sceneId]?.fogEnabled === true);
  // The draft locks while Done is pending (journal/pendingSave.ts), so nothing changed then is lost when the acknowledgment closes the pane.
  const [state, setState] = useState(() => saveState<PinEdit>(pinEditOf(pin, pages)));
  const { draft: edit, pending: saving, failure } = state;
  const { draft } = edit;
  const commit = pinCommit(pin, draft);
  // Only Done sends it, so a swipe springs back while there is something to send, until Done has sent it (docs/design/design-v1-sheet-swipe.md 4.5).
  useUnsavedInput(!saving && commit.kind !== "unchanged");
  const setDraft = (change: (d: PinDraft) => PinDraft) => setState((s) => editDraft(s, (e) => changePin(e, pin, pages, change)));
  // What another DM changes meanwhile (rules.ts followPin), before the pane is painted, so no press on Done sends what stood there before.
  // While Done is pending the draft stays locked, and this runs again once the answer unlocks it.
  useLayoutEffect(() => {
    if (!saving) setState((s) => editDraft(s, (e) => followPin(e, pin, pages)));
  }, [pin, pages, saving]);
  const asked = pinAsked(edit, pages, members);
  // By its words but for the label, which follows what the DM types on. The linked page may be renamed meanwhile.
  const question = asked && asked.before + asked.after;
  const answers = useAnswersOnceRead(question ?? "");
  const problemRef = useRef<HTMLParagraphElement>(null);
  // On a small phone the line may stand under the foot, and a Done that saved nothing would seem to do nothing.
  useEffect(() => {
    void problemRef.current?.scrollIntoView({ block: "nearest" });
  }, [failure, question]);
  const connected = useRoomView((s) => s.connection === "open");
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const fieldRef = useRef<HTMLDivElement>(null);
  const ordered = useMemo(() => groupPages(Object.values(pages)).flatMap((g) => g.pages), [pages]);
  // The pane goes with its pin, which another DM may delete meanwhile. Of a save under way its answer tells.
  const letGo = useHeldForm(saving || commit.kind === "unchanged" ? null : { of: `your changes to the pin${pin.label ? ` ${pin.label}` : ""}`, stops: mapThingStops("pin", pin) });
  const audience = pinAudience(draft, pages, members);

  useEffect(() => {
    // Placed at the marker by keys, the pin has its label typed next on a tablet too. Heard once, so a later tap on the pin raises no on-screen keyboard.
    const placement = scope.get(placementSlot);
    const byMarker = placement.keyed === pin.id;
    if (byMarker) placement.keyed = null;
    if (isCoarsePointer() && !byMarker) return;
    const input = fieldRef.current?.querySelector("input");
    input?.focus();
    input?.select();
  }, []);

  // The pane stays until the server has taken the pin (rules.ts pinSaveAnswer), and says itself why it did not.
  const done = (pressedAt: number) => {
    if (saving || commit.kind === "tooLong") return;
    if (commit.kind === "unchanged") {
      props.onClose();
      return;
    }
    const asks = pinQuestion(edit, pin, pages);
    if (asks !== null) {
      setState((s) => saveState(askPin(s.draft, pages, asks)));
      return;
    }
    // The second half of a double tap on the Done that asked is no answer.
    if (asked !== null && !answers(pressedAt)) return;
    const n = actions.dispatch(
      pinDone({ pins: { [pin.id]: pin }, journal: pages }, commit.pin, commit.only),
      {
        quiet: true,
        onAnswer: (answer, refusal) => {
          // The pin as the room has it by this answer, which the pane may not have drawn yet.
          const { view } = room.getState();
          const now = refusal?.message === PIN_CHANGED ? view?.pins[pin.id] : undefined;
          const crossed = view && now ? crossedPin(edit, now, view.journal) : null;
          // The change that came first was the very same, so nothing is left to save or to say.
          const holds = crossed !== null && pinCommit(now!, crossed.draft).kind === "unchanged";
          if (!mounted.current) {
            // Closed while pending: no draft is left to show why, so a failure says so in a toast.
            const text = holds ? null : closedAnswerText("pin", answer, refusal);
            if (text) ui.notify(text, "error");
            return;
          }
          const outcome = holds ? ({ kind: "closed" } as const) : pinSaveAnswer(answer, refusal);
          if (outcome.kind === "closed") {
            props.onClose();
            return;
          }
          setState((s) => {
            const { state: answered } = saveAnswered(s, outcome);
            return crossed ? { ...answered, draft: crossed } : answered;
          });
        },
      },
    );
    setState((s) => {
      // This press has answered what the last one asked, so a refusal for another reason says nothing of it.
      const answered = { ...s, draft: { ...s.draft, asked: null } };
      return n === null ? saveNotSent(answered, "The pin could not be sent. Your changes are still here.") : saveSent(answered);
    });
  };
  // Done already sent the pin as it is, and it still lands, so closing then discards nothing and says where the save stands.
  const close = () => {
    if (saving) ui.notify(pendingCloseText("pin", connected));
    props.onClose();
  };
  props.dismissRef.current = close;
  const remove = () => {
    letGo();
    actions.dispatch({ t: "pin.remove", pinId: pin.id });
    props.onClose();
  };
  const openPage = (pageId: string) => {
    scope.get(journalSlot).setState({ pageId });
    ui.openPanel("journal", undefined, { link: true });
  };

  // One column no wider than the pane: a field's own minimum width would otherwise widen it and scroll the pane sideways.
  return (
    <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(2) }}>
      <PaneHeader
        sticky="pane"
        title="Pin"
        closeLabel={saving ? "Close" : "Close without saving"}
        onClose={close}
        grab={props.sheet}
        controls={props.controls}
      />
      {/*
        Held as a whole while Done is pending, as editDraft refuses their edits: the label, the page, the color and DM only.
        The group stops each control and draws it off. Done stays outside it, busy, and Delete waits.
      */}
      <Held held={saving} aria-busy={saving}>
        <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(2) }}>
          <div ref={fieldRef}>
            <TypeAlone
              type="text"
              aria-label="Pin label"
              placeholder="Label (optional)"
              maxLength={MAX_NAME}
              value={draft.label}
              {...{ [SAVED_VALUE_ATTR]: pin.label ?? "" }}
              onChange={(e) => {
                const label = e.target.value;
                setDraft((d) => ({ ...d, label }));
              }}
              onKeyDown={(e) => {
                // A held Enter is still the press that placed the pin, not Done.
                if (e.key === "Enter" && !e.repeat) done(e.timeStamp);
              }}
            />
          </div>
          {/* The Go stands on the list's own line, and under it where the two don't fit. */}
          <div style={{ display: "flex", alignItems: "flex-end", gap: theme.space(2), flexWrap: "wrap" }}>
            <div style={{ flex: "1 1 180px", minWidth: 0 }}>
              <ChooseLong
                label="Linked page"
                value={draft.pageId ?? ""}
                onChange={(e) => {
                  const pageId = e.target.value === "" ? null : e.target.value;
                  setDraft((d) => withPage(pin, d, pageId, pages));
                }}
              >
                <option value="">No page</option>
                {ordered.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title} ({accessText(p.access, members)})
                  </option>
                ))}
              </ChooseLong>
            </div>
            {draft.pageId !== null && pages[draft.pageId] ? <Go onClick={() => openPage(draft.pageId!)}>Open page</Go> : null}
          </div>
          <Swatches flush label="Pin color" value={draft.color} options={MEMBER_COLORS} onChange={(color) => setDraft((d) => ({ ...d, color }))} />
          <TickBox checked={draft.dmOnly} onChange={(on) => setDraft((d) => withDmOnly(d, on))} label="DM only" />
        </div>
      </Held>
      <div role="status" style={{ fontSize: theme.font.body14, overflowWrap: "anywhere" }}>
        <span style={{ color: theme.color.textMuted }}>Who will see it: </span>
        {audience}
      </div>
      {draft.autoDmOnly === "restricted" ? <Note>DM only turned on, because the page it was linked to was not for every player. Turn DM only off to let players see the pin.</Note> : null}
      {draft.autoDmOnly === "deleted" ? <Note>DM only turned on, because the page it was linked to was deleted. Turn DM only off to let players see the pin.</Note> : null}
      {!draft.dmOnly && audience !== "Only the DM" && playersAway !== null ? <Help>Players are on another {playersAway}, so they see it once they come here.</Help> : null}
      {fog && !draft.dmOnly && audience !== "Only the DM" ? <Help>The fog still hides it while it covers the pin.</Help> : null}
      {commit.kind === "tooLong" ? <Note>A label is at most {MAX_NAME} characters.</Note> : null}
      {failure !== null || asked !== null ? (
        <p ref={problemRef} role="alert" style={{ margin: 0, fontSize: theme.font.small, color: theme.color.dangerText, overflowWrap: "anywhere" }}>
          {/* A refusal for a change that came first is followed by who will see what now, which the next Done agrees to. */}
          {failure !== null && asked !== null ? `${failure} ` : failure}
          {asked && <Asked {...asked} />}
        </p>
      ) : null}
      {saving ? <Loading text={connected ? "Saving the pin…" : "Waiting for the connection to save…"} /> : null}
      <Foot card>
        <ActionRow
          act={
            <Main busy={saving} busyWords="Saving the pin" disabled={commit.kind === "tooLong"} onClick={(e) => done(e.timeStamp)}>
              Done
            </Main>
          }
          away={
            <Remove about={pin.id} title="Delete this pin" disabled={saving} onRemove={remove}>
              Delete
            </Remove>
          }
        />
      </Foot>
    </div>
  );
}

/** The question, whose label a screen reader hears as the question comes up and not again at each letter typed into it. */
function Asked({ before, label, after }: PinAsked) {
  return (
    <>
      {before}
      <span aria-live="off">{label}</span>
      {after}
    </>
  );
}
