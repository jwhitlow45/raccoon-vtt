import { useEffect, useId, useRef, useState, type RefObject } from "react";
import type { Character, ClassLevel, HitDieSize } from "#shared/model.ts";
import { CLASS_NAMES, type ClassId } from "#shared/rules/classResources.ts";
import { MAX_CLASSES, MAX_LEVEL, THIRD_CLASSES, THIRD_FROM } from "#shared/rules/spellSlots.ts";
import { DiscardQuestion } from "../../components/Dialog.tsx";
import { FieldRow } from "../../components/Field.tsx";
import { Held } from "../../components/Held.tsx";
import { aboutOf, ActionRow, Add, ChooseLong, Leave, Line, Main, RemoveStep, Step, TickBox } from "../../components/kinds/index.ts";
import { Notice } from "../../components/Notice.tsx";
import { Help } from "../../components/Panel.tsx";
import { useQuestionUnder } from "../../components/questionUnder.ts";
import { useArmed } from "../../components/useArmed.ts";
import { UnsavedInput } from "../../lib/sheetSwipe.ts";
import { theme } from "../../lib/theme.ts";
import { useRoomActions } from "../../state/view.ts";
import { DiscardFoot } from "../clock/DiscardFoot.tsx";
import { useDiscard } from "../clock/useDiscard.ts";
import { partWords, samePart } from "../edits/parts.ts";
import { sheetNews, useSheetSave } from "../edits/useSheetSave.ts";
import { CHARACTER_GONE, usePendingNumbers } from "../tokens/characterPage.ts";
import { SheetDialog } from "../tokens/SheetDialog.tsx";
import { Select } from "../tokens/ui.tsx";
import { classChoices, lowering, newRow, pickLine, preview, rowsClasses, savePatch, startRows, type ClassRow } from "./logic.ts";

const DIES: HitDieSize[] = [6, 8, 10, 12];
const CLASSES_FULL = `A character holds at most ${MAX_CLASSES} classes. Remove one to add another.`;
const THIRD_HELP = "From level 3. Its slots follow the one-third caster table, which is not in SRD 5.2.1.";

/**
 * The Classes sheet (docs/design/design-v1-slots.md 3.1): one row per class
 * with its level, an Other class with its Hit Point Die, and a Fighter's or
 * Rogue's "Its subclass casts spells". Under the rows, what the classes
 * give and the level they add up to. Save sends the classes and their sum
 * as the level in one character.update, and a Save that lowers the level
 * asks first. Saving no classes removes them and keeps the
 * level. A character with none starts on one row with no class picked, as
 * Add a class adds, and Save stays off until each row has one. A bottom
 * sheet on a phone held upright, the dialog elsewhere.
 *
 * With `gone` the character is the viewer's no longer: `character` is its
 * last copy, the rows stay as typed and nothing can be saved.
 */
export function ClassesSheet(props: { character: Character; gone?: boolean; opener: RefObject<HTMLElement | null>; onClose(): void }) {
  const { character } = props;
  const actions = useRoomActions();
  const keyRef = useRef(0);
  const newKey = () => `row${(keyRef.current += 1)}`;
  const [rows, setRows] = useState<ClassRow[]>(() => startRows(character, newKey));
  // The one row of a character with no classes takes focus as the sheet opens, since picking its class is all there is to do.
  const [startKey] = useState(() => (rows.length === 1 && rows[0]!.id === null ? rows[0]!.key : null));
  const [opened, setOpened] = useState(() => JSON.stringify(rows.map(({ key: _k, ...r }) => r)));
  // The classes the rows were taken from, and the room's now.
  const [base, setBase] = useState<readonly ClassLevel[]>(character.classes ?? []);
  const held = character.classes ?? [];
  const addButton = useRef<HTMLButtonElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const focusNext = useRef<string | null>(null);
  const formId = useId();
  // A level still being typed counts, since Back closes the sheet without the field losing focus.
  const levels = usePendingNumbers<Record<string, number>>(Object.fromEntries(rows.map((r) => [r.key, r.level])));
  const typed = JSON.stringify(rows.map(({ key, ...r }) => ({ ...r, level: levels.typed[key] })));
  // The rows as Save would send them now, so the lines and the button go with a level still being typed.
  const now = rows.map((r) => ({ ...r, level: levels.typed[r.key] ?? r.level }));
  const mine = rowsClasses(now);
  const news = sheetNews("These classes have", "classes", { base, now: held, mine }, partWords("classes", held).replaceAll("\n", "; "));
  const { sending, error, discard, onNews, submit: save } = useSheetSave({ name: `Classes of ${character.name}`, target: { t: "character.update", characterId: character.id }, part: "classes", now: held, news, onClose: props.onClose });
  const dirty = !sending && typed !== opened;
  // Rows nobody touched follow the room's.
  const follows = !sending && typed === opened && !samePart(base, held);
  useEffect(() => {
    if (!follows) return;
    const next = startRows(character, newKey);
    setRows(next);
    setOpened(JSON.stringify(next.map(({ key: _k, ...r }) => r)));
    setBase(character.classes ?? []);
  }, [follows, character]);
  // By what the rows say, so a level that commits once the question was asked leaves it standing.
  const { armed, leave, onClose, stay } = useDiscard(dirty, () => (discard(), props.onClose()), typed);
  // An added row takes focus on its Class, and a removed one hands it to the next row's Class, else Add a class.
  useEffect(() => {
    const key = focusNext.current;
    if (key === null) return;
    focusNext.current = null;
    const next = key === "" ? null : body.current?.querySelector<HTMLElement>(`[data-class-row="${key}"] select`);
    (next ?? addButton.current)?.focus();
  }, [rows]);

  const shown = preview(now, character.level);
  const lower = lowering(character.name, character.level, now);
  // A change takes the question back, and the next Save asks again. So does one of the character's level from elsewhere, which the words name, and the character going to somebody else, or the question would come up by itself once it is back.
  const lowers = aboutOf(character.id, typed, lower, props.gone === true);
  const [lowerAsked, setLowerAsked] = useArmed(lowers);
  const asksLower = lowerAsked && lower !== null && !sending;
  // The question opens in the form, with the lines on what the rows give between it and the foot, so its red button never comes up where Save was pressed.
  const { around, step, again } = useQuestionUnder(asksLower ? "lower" : null);
  const patch = props.gone ? null : savePatch(now, character.level);
  const pick = pickLine(now);
  const full = newRow(rows, "") === null;

  const set = (key: string, change: Partial<ClassRow>) => {
    setRows((list) => list.map((r) => (r.key === key ? { ...r, ...change } : r)));
  };
  const remove = (key: string) => {
    const i = rows.findIndex((r) => r.key === key);
    focusNext.current = rows[i + 1]?.key ?? "";
    setRows(rows.filter((r) => r.key !== key));
  };
  const add = () => {
    const row = newRow(rows, newKey());
    if (!row) return;
    focusNext.current = row.key;
    setRows([...rows, row]);
  };

  const submit = () => {
    stay();
    if (sending || !patch) return;
    if (asksLower) again();
    else if (lower) setLowerAsked(true);
    else send(patch);
  };
  const send = (patch: NonNullable<ReturnType<typeof savePatch>>) => {
    if (!samePart(mine, held)) return save({ base, now: held, mine });
    // The classes are the room's already, and only the level may differ.
    if (patch.level !== undefined) actions.dispatch({ t: "character.update", characterId: character.id, patch: { level: patch.level } });
    discard();
    props.onClose();
  };

  return (
    <SheetDialog
      title="Classes"
      onClose={onClose}
      opener={props.opener}
      width={theme.layout.dialog.md}
      news={news?.text ?? null}
      onNews={onNews}
      statusGrow
      statusAbove={armed}
      status={
        armed ? (
          <DiscardQuestion />
        ) : error ? (
          <span role="alert" style={{ color: theme.color.dangerText }}>
            {error}
          </span>
        ) : null
      }
      footer={
        <DiscardFoot asking={armed} about={aboutOf(typed)} onStay={stay} onDiscard={leave}>
          <div {...around}>
            <ActionRow
              leave={<Leave onClick={leave}>Cancel</Leave>}
              main={
                // Off while the question stands, which is then the way to save. A press on it leads there, and so does Enter in a field.
                <Main submit form={formId} busy={sending} busyWords="Saving" disabled={patch === null} why={asksLower && patch ? lower.ask : undefined} onWhy={again}>
                  Save
                </Main>
              }
            />
          </div>
        </DiscardFoot>
      }
    >
      <UnsavedInput unsaved={dirty} />
      <form
        id={formId}
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
        onKeyDown={(e) => {
          const target = e.target as HTMLElement;
          if (e.key === "Enter" && target instanceof HTMLInputElement && target.type === "checkbox") e.preventDefault();
        }}
      >
        <Held held={sending}>
          <div ref={body} style={{ display: "grid", gap: theme.space(4) }}>
            {props.gone ? (
              <Notice tone="warning" role="alert">
                {CHARACTER_GONE}
              </Notice>
            ) : null}
            {rows.length === 0 ? <Help>No classes. Saving with none removes them and every spent slot and die, and keeps the level.</Help> : null}
            {rows.map((row, i) => (
              <ClassRowFields key={row.key} row={row} level={now[i]!.level} rows={rows} autoFocus={row.key === startKey} onChange={(change) => set(row.key, change)} onPendingLevel={levels.pending(row.key)} onRemove={() => remove(row.key)} />
            ))}
            <Line>
              <Add ref={addButton} why={full ? CLASSES_FULL : undefined} onClick={add}>
                Add a class
              </Add>
            </Line>
            {full ? <Help>{CLASSES_FULL}</Help> : null}
            <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: lower ? theme.space(4) : 0 }}>
              <p role="status" style={{ margin: 0, fontSize: theme.font.body14, lineHeight: theme.leading.body, color: theme.color.dangerText }}>
                {lower ? lower.line : null}
              </p>
              {asksLower && lower && patch ? (
                <div ref={step}>
                  <RemoveStep
                    about={lowers}
                    beside={lower.line}
                    sign="lower"
                    lost={lower.ask}
                    leave="Keep editing"
                    onLeave={() => setLowerAsked(false)}
                    onRemove={() => {
                      setLowerAsked(false);
                      send(patch);
                    }}
                  >
                    {lower.button}
                  </RemoveStep>
                </div>
              ) : null}
              <div role="status" style={{ display: "grid", gap: theme.space(1), fontSize: theme.font.body14, lineHeight: theme.leading.body }}>
                {pick ? <p style={{ margin: 0 }}>{pick}</p> : null}
                {shown.over ? <p style={{ margin: 0, color: theme.color.dangerText }}>{shown.over}</p> : null}
                {shown.gives ? <p style={{ margin: 0 }}>{shown.gives}</p> : null}
                {shown.total ? <p style={{ margin: 0 }}>{shown.sets ? `${shown.total} ${shown.sets}` : shown.total}</p> : null}
              </div>
            </div>
          </div>
        </Held>
      </form>
    </SheetDialog>
  );
}

/** One class row: its class, level and Remove, with an Other class's die or a Fighter's or Rogue's tick, which waits for `level`, the level as it is typed. */
function ClassRowFields(props: { row: ClassRow; level: number; rows: readonly ClassRow[]; autoFocus: boolean; onChange(change: Partial<ClassRow>): void; onPendingLevel(level: number | null | undefined): void; onRemove(): void }) {
  const { row } = props;
  const name = row.id === null ? "New class" : row.id === "other" ? "Other class" : CLASS_NAMES[row.id];
  const third = row.id !== null && row.id !== "other" && THIRD_CLASSES.has(row.id);
  const below = props.level < THIRD_FROM;
  return (
    <div data-class-row={row.key} role="group" aria-label={name} style={{ display: "grid", gap: theme.space(2) }}>
      {/* The class on a line of its own, its level and Remove under it, so a phone never leaves Remove alone on a line. */}
      <Select<ClassId | "other" | "">
        label="Class"
        autoFocus={props.autoFocus}
        value={row.id ?? ""}
        options={[...(row.id === null ? [{ value: "" as const, label: "Pick a class" }] : []), ...classChoices(props.rows, row).map((id) => ({ value: id, label: id === "other" ? "Other class" : CLASS_NAMES[id] }))]}
        onChange={(id) => id && props.onChange({ id, third: false })}
      />
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: theme.space(2) }}>
        <Step label={`${name} level`} value={row.level} min={1} max={MAX_LEVEL} onChange={(level) => props.onChange({ level })} onPending={props.onPendingLevel} enterStays />
        <Leave sign="close" onClick={props.onRemove}>
          {row.id === null ? "Remove new class" : `Remove ${name}`}
        </Leave>
      </div>
      {row.id === "other" ? (
        <FieldRow label="Hit Point Die">
          <ChooseLong aria-label="Hit Point Die" value={String(row.die)} onChange={(e) => props.onChange({ die: Number(e.target.value) as HitDieSize })}>
            {DIES.map((d) => (
              <option key={d} value={String(d)}>
                {`d${d}`}
              </option>
            ))}
          </ChooseLong>
        </FieldRow>
      ) : null}
      {third ? <TickBox label="Its subclass casts spells" help={THIRD_HELP} checked={row.third && !below} aria-disabled={below} onChange={(on) => !below && props.onChange({ third: on })} /> : null}
    </div>
  );
}
