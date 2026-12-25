import { useEffect, useId, useRef, useState, type RefObject } from "react";
import type { Character, HitDieSize } from "#shared/model.ts";
import { CLASS_NAMES, type ClassId } from "#shared/rules/classResources.ts";
import { MAX_LEVEL, THIRD_CLASSES, THIRD_FROM } from "#shared/rules/spellSlots.ts";
import { Button } from "../../components/Button.tsx";
import { Checkbox } from "../../components/Checkbox.tsx";
import { DiscardQuestion, ONE_ROW, ONE_ROW_CANCEL } from "../../components/Dialog.tsx";
import { FieldRow, Select } from "../../components/Field.tsx";
import { Held } from "../../components/Held.tsx";
import { aboutOf } from "../../components/kinds/asking.ts";
import { Notice } from "../../components/Notice.tsx";
import { Help } from "../../components/Panel.tsx";
import { useArmed } from "../../components/useArmed.ts";
import { UnsavedInput } from "../../lib/sheetSwipe.ts";
import { theme } from "../../lib/theme.ts";
import { useRoomActions, useRoomUi } from "../../state/view.ts";
import { DISCARD, DISCARD_WORD, useDiscard } from "../clock/useDiscard.ts";
import { CHARACTER_GONE, usePendingNumbers } from "../tokens/characterPage.ts";
import { SheetDialog } from "../tokens/SheetDialog.tsx";
import { SmallButton, Stepper } from "../tokens/ui.tsx";
import { classChoices, lowering, newRow, pickLine, preview, savePatch, startRows, type ClassRow } from "./logic.ts";

const DIES: HitDieSize[] = [6, 8, 10, 12];
const THIRD_HELP = "From level 3. Its slots follow the one-third caster table, which is not in SRD 5.2.1.";

/**
 * The Classes sheet (docs/design/design-v1-slots.md 3.1): one row per class
 * with its level, an Other class with its Hit Point Die, and a Fighter's or
 * Rogue's "Its subclass casts spells". Under the rows, what the classes
 * give and the level they add up to. Save sends the classes and their sum
 * as the level in one character.update, and a Save that lowers the level
 * asks for a second tap. Saving no classes removes them and keeps the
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
  const ui = useRoomUi();
  const keyRef = useRef(0);
  const newKey = () => `row${(keyRef.current += 1)}`;
  const [rows, setRows] = useState<ClassRow[]>(() => startRows(character, newKey));
  // The one row of a character with no classes takes focus as the sheet opens, since picking its class is all there is to do.
  const [startKey] = useState(() => (rows.length === 1 && rows[0]!.id === null ? rows[0]!.key : null));
  const [opened] = useState(() => JSON.stringify(rows.map(({ key: _k, ...r }) => r)));
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mounted = useRef(true);
  const addButton = useRef<HTMLButtonElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const focusNext = useRef<string | null>(null);
  const formId = useId();
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  // A level still being typed counts, since Back closes the sheet without the field losing focus.
  const levels = usePendingNumbers<Record<string, number>>(Object.fromEntries(rows.map((r) => [r.key, r.level])));
  const typed = JSON.stringify(rows.map(({ key, ...r }) => ({ ...r, level: levels.typed[key] })));
  const dirty = !sending && typed !== opened;
  // By what the rows say, so a level that commits once the question was asked leaves it standing.
  const { armed, leave, onClose, stay } = useDiscard(dirty, props.onClose, typed);
  // An added row takes focus on its Class, and a removed one hands it to the next row's Class, else Add a class.
  useEffect(() => {
    const key = focusNext.current;
    if (key === null) return;
    focusNext.current = null;
    const next = key === "" ? null : body.current?.querySelector<HTMLElement>(`[data-class-row="${key}"] select`);
    (next ?? addButton.current)?.focus();
  }, [rows]);

  // The rows as Save would send them now, so the lines and the button go with a level still being typed.
  const now = rows.map((r) => ({ ...r, level: levels.typed[r.key] ?? r.level }));
  const shown = preview(now, character.level);
  const lower = lowering(character.name, character.level, now);
  // A change disarms the second tap, which then asks again. So does one of the character's level from elsewhere, which the words name.
  const [lowerArmed, setLowerArmed] = useArmed(aboutOf(character.id, typed, lower));
  const patch = props.gone ? null : savePatch(now, character.level);
  const pick = pickLine(now);

  const set = (key: string, change: Partial<ClassRow>) => {
    setError(null);
    setRows((list) => list.map((r) => (r.key === key ? { ...r, ...change } : r)));
  };
  const remove = (key: string) => {
    setError(null);
    const i = rows.findIndex((r) => r.key === key);
    focusNext.current = rows[i + 1]?.key ?? "";
    setRows(rows.filter((r) => r.key !== key));
  };
  const add = () => {
    const row = newRow(rows, newKey());
    if (!row) return;
    setError(null);
    focusNext.current = row.key;
    setRows([...rows, row]);
  };

  const submit = () => {
    stay();
    if (sending || !patch) return;
    if (lower && !lowerArmed) {
      setLowerArmed(true);
      return;
    }
    const n = actions.dispatch(
      { t: "character.update", characterId: character.id, patch },
      {
        quiet: true,
        onAnswer: (answer, refusal) => {
          if (!mounted.current) {
            if (answer === "refused") ui.notify(refusal?.text ?? "Not saved.", "error");
            return;
          }
          if (answer === "refused") {
            setSending(false);
            setError(refusal?.text ?? "Not saved.");
          } else props.onClose();
        },
      },
    );
    if (n === null) setError("That could not be sent. Check it and try again.");
    else {
      setSending(true);
      setError(null);
    }
  };

  const mainLabel = sending ? "Saving…" : lower && lowerArmed ? lower.button : "Save";
  return (
    <SheetDialog
      title="Classes"
      onClose={onClose}
      opener={props.opener}
      width={theme.layout.dialog.md}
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
        <div style={ONE_ROW}>
          <Button variant={armed ? "danger" : "secondary"} armed={armed} aria-label={armed ? DISCARD : undefined} onClick={leave} style={ONE_ROW_CANCEL}>
            {armed ? DISCARD_WORD : "Cancel"}
          </Button>
          <Button variant="primary" type="submit" form={formId} busy={sending} disabled={patch === null} style={{ flex: "1 1 auto" }}>
            {mainLabel}
          </Button>
        </div>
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
            <div>
              <SmallButton ref={addButton} icon="plus" disabled={newRow(rows, "") === null} onClick={add}>
                Add a class
              </SmallButton>
            </div>
            <div role="status" style={{ display: "grid", gap: theme.space(1), fontSize: theme.font.body14, lineHeight: theme.leading.body }}>
              {pick ? <p style={{ margin: 0 }}>{pick}</p> : null}
              {shown.over ? <p style={{ margin: 0, color: theme.color.dangerText }}>{shown.over}</p> : null}
              {shown.gives ? <p style={{ margin: 0 }}>{shown.gives}</p> : null}
              {shown.total ? <p style={{ margin: 0 }}>{shown.sets ? `${shown.total} ${shown.sets}` : shown.total}</p> : null}
              {lower ? <p style={{ margin: 0, color: theme.color.dangerText }}>{lower.line}</p> : null}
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
      <Select aria-label="Class" autoFocus={props.autoFocus} value={row.id ?? ""} onChange={(e) => e.target.value && props.onChange({ id: e.target.value as ClassId | "other", third: false })} style={{ width: "100%", minWidth: 0, maxWidth: "100%" }}>
        {row.id === null ? <option value="">Pick a class</option> : null}
        {classChoices(props.rows, row).map((id) => (
          <option key={id} value={id}>
            {id === "other" ? "Other class" : CLASS_NAMES[id]}
          </option>
        ))}
      </Select>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: theme.space(2) }}>
        <Stepper label={`${name} level`} value={row.level} step={1} min={1} max={MAX_LEVEL} onChange={(level) => props.onChange({ level })} onPending={props.onPendingLevel} enterStays />
        <SmallButton icon="delete" label={row.id === null ? "Remove new class" : `Remove ${name}`} onClick={props.onRemove} />
      </div>
      {row.id === "other" ? (
        <FieldRow label="Hit Point Die">
          <Select aria-label="Hit Point Die" value={String(row.die)} onChange={(e) => props.onChange({ die: Number(e.target.value) as HitDieSize })}>
            {DIES.map((d) => (
              <option key={d} value={String(d)}>
                {`d${d}`}
              </option>
            ))}
          </Select>
        </FieldRow>
      ) : null}
      {third ? <Checkbox label="Its subclass casts spells" help={THIRD_HELP} checked={row.third && !below} aria-disabled={below} onChange={(on) => !below && props.onChange({ third: on })} /> : null}
    </div>
  );
}
