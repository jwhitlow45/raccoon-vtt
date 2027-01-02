import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import type { InitEntry } from "#shared/model.ts";
import { aboutOf, Act, FillIn, Line, Main, Part, TypeAlone } from "../../components/kinds/index.ts";
import { useHeldForm } from "../../components/heldForms.ts";
import { Help } from "../../components/Panel.tsx";
import { useLeaveAsk } from "../../components/useLeaveAsk.tsx";
import type { Stops } from "../../lib/drafts.ts";
import { startInScrollBox } from "../../lib/reveal.ts";
import { theme } from "../../lib/theme.ts";
import { randomTag } from "../../state/ids.ts";
import { useScoped } from "../../state/scope.ts";
import { useRoomActions, useRoomStore, useRoomUi, useRoomView } from "../../state/view.ts";
import { announcerSlot } from "../announce/service.ts";
import { takeOverPanelScroll } from "../panels.ts";
import { entryStops, FIGHT_OVER, seatStops } from "../tokens/formStops.ts";
import { LeaveRow } from "../tokens/LeaveRow.tsx";
import { changedWords, entryName, groupEntries, typedChanges, valueText, type ValueField } from "./logic.ts";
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
  /** What was typed in each box, the entries the box stood for then, and the initiative each had as the first of it was typed. */
  const [typed, setTyped] = useState<Record<string, { text: string; entryIds: readonly string[]; was: Readonly<Record<string, number | null>> }>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const byId = useMemo(() => new Map(entries.map((e) => [e.id, e])), [entries]);
  // A number whose creatures have all left the order stands for nobody, and not for another of their kind that joins under the same key.
  const texts = useMemo(() => Object.fromEntries(Object.entries(typed).flatMap(([key, { text, entryIds }]) => (entryIds.some((id) => byId.has(id)) ? [[key, text] as const] : []))), [typed, byId]);
  const type = (field: { key: string; group: readonly string[] }, text: string) => {
    const had = texts[field.key] === undefined ? {} : typed[field.key]!.was;
    setTyped({ ...typed, [field.key]: { text, entryIds: field.group, was: Object.fromEntries(field.group.map((id) => [id, had[id] !== undefined ? had[id] : now(id)])) } });
    // What was wrong with the text before says nothing of this one, nor of a creature that took the place of the one it was typed for.
    setErrors(({ [field.key]: _, ...others }) => others);
  };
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

  const fields = useMemo(() => {
    const out: (ValueField & { label: string; first: InitEntry; count: number; group: string[] })[] = [];
    /** Whom a box's number goes to. One that joined since it was typed shares it too, but for a value of its own. */
    const meant = (key: string, group: string[]) => (texts[key] === undefined ? group : group.filter((id) => typed[key]!.entryIds.includes(id) || byId.get(id)!.value === null));
    for (const group of groupEntries(entries)) {
      const rows = group.entryIds.map((id) => byId.get(id)!).filter(Boolean);
      const first = rows[0];
      if (!first) continue;
      // One left of a group keeps the group's box, with what was typed for both.
      if (!split.has(group.key)) {
        const shared = rows.every((r) => r.value === first.value) ? valueText(first.value) : "";
        const token = first.tokenId !== undefined ? view.tokens[first.tokenId] : undefined;
        const base = (rows.length > 1 ? token?.name : undefined) ?? entryName(view, first, labels);
        out.push({ key: group.key, group: group.entryIds, entryIds: meant(group.key, group.entryIds), text: texts[group.key] ?? shared, label: base, first, count: rows.length });
        continue;
      }
      for (const row of rows) {
        const key = `entry:${row.id}`;
        out.push({ key, group: [row.id], entryIds: [row.id], text: texts[key] ?? valueText(row.value), label: entryName(view, row, labels), first: row, count: 1 });
      }
    }
    return out;
  }, [entries, byId, split, texts, typed, view]);
  const now = (id: string) => byId.get(id)?.value ?? null;
  // Only Save sends the values typed, so a sheet's swipe springs back while any is typed (docs/design/design-v1-sheet-swipe.md 4.5), and every other way out asks. A value put back, or typed for a creature that has left the order, holds nothing.
  const changes = typedChanges(fields, texts, now);
  const leaving = useLeaveAsk({ unsaved: changes.unsent, about: aboutOf(texts), leave: props.onDone, of: "the initiative values you typed", stops: valuesStop });

  const changedLine = (field: ValueField) => {
    const was = typed[field.key]?.was ?? {};
    return texts[field.key] === undefined ? null : changedWords(field.text, field.entryIds.map((id) => ({ name: entryName(view, byId.get(id)!, labels), now: now(id), was: was[id] })));
  };

  const save = (e?: FormEvent) => {
    e?.preventDefault();
    setErrors(changes.errors);
    if (Object.keys(changes.errors).length > 0) return;
    saveValues(room, actions, ui, changes.values, new Map(changes.values.map(({ entryId }) => [entryId, entryName(view, byId.get(entryId)!, labels)])));
    props.onDone();
  };

  // Enter moves to the next box, like a spreadsheet, and saves after the last one.
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    const inputs = [...(e.currentTarget.form?.querySelectorAll("input") ?? [])];
    const next = inputs[inputs.indexOf(e.currentTarget) + 1];
    if (next) next.focus();
    else save();
  };

  return (
    <form ref={formRef} onSubmit={save}>
      <Part>
        <Help>Type each roll as rolled. Leave a box empty to clear it.</Help>
        <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(1) }}>
          {fields.map((field) => {
            const error = texts[field.key] === undefined ? undefined : errors[field.key];
            const changed = changedLine(field);
            return (
              <li key={field.key}>
                {typedChanges([field], texts, now).unsent ? <TypedValue entryIds={typed[field.key]!.entryIds} name={field.label} /> : null}
                {/* The sign and the box go together and keep the row's right end, so the boxes make one column to type down. Split gives way first, to under the name. The two go under the name only where they would leave it less than its longest word. */}
                <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "flex-end", gap: theme.space(2) }}>
                  {/* As tall as the controls beside it, the face centered in it, so the row's boxes agree in height (TYPE-SEVERAL-ALIGN). */}
                  <span style={{ flex: "none", display: "grid", placeItems: "center", width: PORTRAIT_PX, height: theme.touch }}>
                    <Portrait entry={field.first} size={PORTRAIT_PX} />
                  </span>
                  <div style={{ flex: "1 1 0", minWidth: "min-content" }}>
                    <Line>
                      <span style={{ flex: "1 1 0", minWidth: "min-content" }}>
                        <span style={{ display: "block", fontWeight: theme.weight.strong, lineHeight: theme.leading.tight, ...wholeWords(field.label) }}>
                          {rowName(field.label)}
                          {field.entryIds.length > 1 ? <span style={{ color: theme.color.textMuted, fontWeight: theme.weight.regular }}> ({field.entryIds.length} share one roll)</span> : null}
                        </span>
                        {error ? (
                          <span role="alert" style={{ display: "block", color: theme.color.dangerText, fontSize: theme.font.small }}>
                            {error}
                          </span>
                        ) : null}
                      </span>
                      {field.count > 1 ? (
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
                        type(field, t.startsWith("-") ? t.slice(1) : `-${t}`);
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
                        onChange={(e) => type(field, e.target.value)}
                        onKeyDown={onKeyDown}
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
