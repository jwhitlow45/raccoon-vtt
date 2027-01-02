import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import type { InitEntry } from "#shared/model.ts";
import { aboutOf, Act, FillIn, Line, Main, Part, TypeAlone } from "../../components/kinds/index.ts";
import { useHeldForm } from "../../components/heldForms.ts";
import { Help } from "../../components/Panel.tsx";
import { useLeaveAsk } from "../../components/useLeaveAsk.tsx";
import type { Stops } from "../../lib/drafts.ts";
import { PRESS_AGAIN_MS } from "../../lib/pressAgain.ts";
import { startInScrollBox } from "../../lib/reveal.ts";
import { theme } from "../../lib/theme.ts";
import { randomTag } from "../../state/ids.ts";
import { useScoped } from "../../state/scope.ts";
import { useRoomActions, useRoomStore, useRoomUi, useRoomView } from "../../state/view.ts";
import { announcerSlot } from "../announce/service.ts";
import { takeOverPanelScroll } from "../panels.ts";
import { entryStops, FIGHT_OVER, seatStops } from "../tokens/formStops.ts";
import { LeaveRow } from "../tokens/LeaveRow.tsx";
import { changedRows, changedWords, rowNames, typeFor, typedChanges, valueBoxes, valueText, type TypedValues } from "./logic.ts";
import { Portrait } from "./parts.tsx";
import { rowName, wholeWords } from "./rowBuild.ts";
import { saveValues } from "./sendValues.ts";
import { useLabels } from "../../state/labels.ts";

const valuesStop: Stops = (s) => seatStops(s) ?? (s.view && !s.view.encounter ? FIGHT_OVER : null);

/** A value typed and not saved yet, so that one whose creature leaves the order meanwhile is told of by itself. The form goes on with the others. */
function TypedValue({ entryIds, name }: { entryIds: readonly string[]; name: string }): null {
  useHeldForm({ of: `the initiative you typed for ${name}`, stops: entryStops(entryIds) });
  return null;
}

/**
 * What changed under a number typed and not saved. It is said as the number
 * changes (`stands`), and not again with each digit typed after it, which
 * the line follows. The box it stands beside is described by it too.
 */
function Changed(props: { id: string; name: string; words: string; stands: string }) {
  const { id, name, words, stands } = props;
  const announcer = useScoped(announcerSlot);
  const shown = useRef<string | null>(null);
  useEffect(() => {
    shown.current = `${name}: ${words}`;
  });
  useEffect(() => {
    announcer.say([{ key: `typed:${randomTag()}`, text: shown.current!, channel: "room", kind: "notice", read: () => shown.current }]);
  }, [announcer, stands]);
  useEffect(() => () => void (shown.current = null), []);
  return (
    // As wide as the row under the name, since beside Split and the box it would be a word or two to a line.
    <p id={id} style={{ margin: `0 0 0 ${PORTRAIT_PX + theme.space(2)}px`, color: theme.color.warning, fontSize: theme.font.small }}>
      {words}
    </p>
  );
}

/** A row's line under its name, with the number it tells of and when it came up, and the last number the DM can have known the row at. */
type Told = { line: { value: number | null; since: number } | null; known: number | null };

/**
 * For Save values: the initiative to send with a row as the one it showed.
 * A yes to a line that came up less than half a second before the press is
 * none, since nobody has read it (useAnswers.ts), so the number goes with the
 * last one the DM can have known: of a line that stood that long, or from
 * before the typing. The room then keeps the other DM's, and the notice
 * offers this one's (sendValues.ts). The half second runs from when the line
 * comes up, which is after the number where the text could not be read yet.
 */
function useKnownValues(fields: readonly { entryIds: readonly string[]; told: ReadonlySet<string> }[], typed: TypedValues, now: (entryId: string) => number | null): (entryId: string, pressedAt: number) => number | null {
  const rows = useRef(new Map<string, Told>());
  const read = (line: Told["line"], at: number) => line !== null && at - line.since >= PRESS_AGAIN_MS;
  useLayoutEffect(() => {
    const at = performance.now();
    for (const { entryIds, told } of fields) {
      for (const id of entryIds) {
        if (!typed[id]) continue;
        const row = rows.current.get(id) ?? { line: null, known: typed[id].was };
        const value = now(id);
        const stands = told.has(id);
        if (row.line && !(stands && row.line.value === value)) rows.current.set(id, { line: null, known: read(row.line, at) ? row.line.value : row.known });
        const { line, known } = rows.current.get(id) ?? row;
        rows.current.set(id, { line: line ?? (stands ? { value, since: at } : null), known });
      }
    }
  }, [fields]);
  return (entryId, pressedAt) => {
    const value = now(entryId);
    const row = rows.current.get(entryId);
    return !row || value === typed[entryId]?.was || read(row.line, pressedAt) ? value : row.known;
  };
}

const PORTRAIT_PX = 32;

/** A number's box, wide enough for "-12". */
const VALUE_PX = 64;

/**
 * The DM types every roll in one pass and saves them with one
 * `encounter.setValues` (design 9.4). Identical monsters share one box by
 * default, since many tables roll once for a group. "Split" gives each of
 * them its own box. Only boxes the DM touched are saved, so a group whose
 * rows already hold different values is never flattened by accident.
 */
export function ValueEntry(props: { entries: InitEntry[]; onDone(): void }) {
  const labels = useLabels();
  const { entries } = props;
  const actions = useRoomActions();
  const room = useRoomStore();
  const ui = useRoomUi();
  const formId = useId();
  const tokens = useRoomView((s) => s.view?.tokens);
  const characters = useRoomView((s) => s.view?.characters);
  const view = useMemo(() => ({ tokens: tokens ?? {}, characters: characters ?? {} }), [tokens, characters]);
  const [split, setSplit] = useState<ReadonlySet<string>>(new Set());
  const [typed, setTyped] = useState<TypedValues>({});
  const byId = useMemo(() => new Map(entries.map((e) => [e.id, e])), [entries]);
  const now = (id: string) => byId.get(id)?.value ?? null;
  const formRef = useRef<HTMLFormElement>(null);
  /*
   * Type several values opens this above itself and turns itself off, so
   * the browser drops focus to the page, and the form may open scrolled out
   * of sight (LP32-A-SRCH-3). The first value field takes focus, from a
   * click and the search's press alike, with the form brought to the
   * panel's top under the round header that sticks over it (globals.css
   * scroll-margin-top).
   */
  useLayoutEffect(() => {
    const form = formRef.current;
    const first = form?.querySelector("input");
    if (!form || !first) return;
    takeOverPanelScroll(form);
    startInScrollBox(form, parseFloat(getComputedStyle(first).scrollMarginTop) || 0);
    first.focus({ preventScroll: true });
  }, []);

  const names = useMemo(() => rowNames(view, entries, labels), [view, entries, labels]);
  const fields = useMemo(() => {
    return valueBoxes(entries, split, typed).map((box) => {
      const rows = box.entryIds.map((id) => ({ id, name: names.get(id)!, now: byId.get(id)!.value, was: typed[id]?.was }));
      const first = byId.get(box.group[0]!)!;
      const token = first.tokenId !== undefined ? view.tokens[first.tokenId] : undefined;
      const shared = box.group.every((id) => byId.get(id)!.value === first.value) ? valueText(first.value) : "";
      return {
        ...box,
        first,
        label: (box.group.length > 1 ? token?.name : undefined) ?? names.get(first.id)!,
        text: box.typed ?? shared,
        error: box.group.map((id) => typed[id]?.error).find(Boolean),
        changed: box.typed === null ? null : changedWords(box.typed, rows),
        /** The rows that line is about. */
        told: new Set(box.typed === null ? [] : changedRows(box.typed, rows).map((row) => row.id)),
      };
    });
  }, [entries, byId, split, typed, view, names]);
  /*
   * A box goes as another DM takes its creature out of its group or puts it
   * into one, and its text goes on in another. So does the focus, or the
   * next digit would be a key pressed on the page.
   */
  const typingFor = useRef<readonly string[] | null>(null);
  useLayoutEffect(() => {
    const ids = typingFor.current;
    if (!ids || (document.activeElement !== null && document.activeElement !== document.body)) return;
    const input = formRef.current?.querySelectorAll("input")[fields.findIndex((f) => f.group.some((id) => ids.includes(id)))];
    input?.focus({ preventScroll: true });
    input?.setSelectionRange(input.value.length, input.value.length);
  }, [fields]);
  // Only Save sends the values typed, so a sheet's swipe springs back while any is typed (docs/design/design-v1-sheet-swipe.md 4.5), and every other way out asks. A value put back, or typed for a creature that has left the order, holds nothing.
  const changes = typedChanges(fields, now);
  const held = aboutOf(Object.entries(typed).filter(([id]) => byId.has(id)));
  const leaving = useLeaveAsk({ unsaved: changes.unsent, about: held, leave: props.onDone, of: "the initiative values you typed", stops: valuesStop });

  const known = useKnownValues(fields, typed, now);
  // A press on Save counts from when it was made, which a busy page hears later and only then submits the form for.
  const pressed = useRef<number | null>(null);
  const save = (at: number) => {
    const wrong = fields.flatMap((f) => (changes.errors[f.key] === undefined ? [] : f.entryIds.flatMap((id) => (typed[id] ? [[id, { ...typed[id], error: changes.errors[f.key]! }] as const] : []))));
    if (wrong.length > 0) return setTyped({ ...typed, ...Object.fromEntries(wrong) });
    saveValues(room, actions, ui, changes.values.map((v) => ({ ...v, was: known(v.entryId, at) })), names);
    props.onDone();
  };

  // Enter moves to the next box, like a spreadsheet, and saves after the last one.
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    const inputs = [...(e.currentTarget.form?.querySelectorAll("input") ?? [])];
    const next = inputs[inputs.indexOf(e.currentTarget) + 1];
    if (next) next.focus();
    else save(e.timeStamp);
  };

  return (
    <form
      ref={formRef}
      onClickCapture={(e) => (pressed.current = e.timeStamp)}
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        save(pressed.current ?? e.timeStamp);
      }}
    >
      <Part>
        <Help>Type each roll as rolled. Leave a box empty to clear it.</Help>
        <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(1) }}>
          {fields.map((field) => {
            const { error, changed } = field;
            const type = (text: string) => setTyped(typeFor(typed, field.entryIds, text, now));
            return (
              <li key={field.key}>
                {typedChanges([field], now).unsent ? <TypedValue entryIds={field.group.filter((id) => typed[id])} name={field.label} /> : null}
                {/* The sign and the box go together and keep the row's right end, so the boxes make one column to type down. Split gives way first, to under the name. The two go under the name only where they would leave it less than its longest word. */}
                <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "flex-end", gap: theme.space(2) }}>
                  {/* As tall as its line, the face centered in it, so the row's boxes agree in height: the controls', or the name's where the controls go under it. */}
                  <span style={{ flex: "none", alignSelf: "stretch", display: "grid", placeItems: "center", width: PORTRAIT_PX }}>
                    <Portrait entry={field.first} size={PORTRAIT_PX} />
                  </span>
                  <div style={{ flex: "1 1 0", minWidth: "min-content" }}>
                    <Line>
                      <span style={{ flex: "1 1 0", minWidth: "min-content" }}>
                        <span style={{ display: "block", fontWeight: theme.weight.strong, lineHeight: theme.leading.tight, ...wholeWords(field.label) }}>
                          {rowName(field.label)}
                          {field.group.length > 1 ? (
                            <span style={{ color: theme.color.textMuted, fontWeight: theme.weight.regular }}> ({field.entryIds.length < field.group.length ? `goes to ${field.entryIds.length} of ${field.group.length}` : `${field.group.length} share one roll`})</span>
                          ) : null}
                        </span>
                        {error ? (
                          <span role="alert" style={{ display: "block", color: theme.color.dangerText, fontSize: theme.font.small }}>
                            {error}
                          </span>
                        ) : null}
                      </span>
                      {field.group.length > 1 ? (
                        <Act onClick={() => setSplit(new Set([...split, field.key]))} aria-label={`Give each ${field.label} its own roll`}>
                          Split
                        </Act>
                      ) : null}
                    </Line>
                  </div>
                  <Line>
                    <FillIn
                      aria-label={`Flip the sign for ${field.label}`}
                      onClick={() => {
                        const t = field.text.trim();
                        type(t.startsWith("-") ? t.slice(1) : `-${t}`);
                      }}
                    >
                      ±
                    </FillIn>
                    <span style={{ flex: "none", width: VALUE_PX }}>
                      <TypeAlone
                        aria-label={`${field.label} Initiative`}
                        data-number=""
                        error={!!error}
                        aria-describedby={changed ? `${formId}:${field.first.id}` : undefined}
                        inputMode="numeric"
                        enterKeyHint="next"
                        autoComplete="off"
                        value={field.text}
                        onChange={(e) => type(e.target.value)}
                        onKeyDown={onKeyDown}
                        onFocus={() => (typingFor.current = field.group)}
                        onBlur={() => (typingFor.current = null)}
                      />
                    </span>
                  </Line>
                </div>
                {changed ? <Changed id={`${formId}:${field.first.id}`} name={field.label} words={changed} stands={field.entryIds.toSorted().map(now).join()} /> : null}
              </li>
            );
          })}
        </ul>
        <LeaveRow
          leave={leaving}
          // Not solid: the panel's one solid button is Next, which stays in view over or under this form.
          main={
            <Main solid={false} submit>
              Save values
            </Main>
          }
        />
      </Part>
    </form>
  );
}
