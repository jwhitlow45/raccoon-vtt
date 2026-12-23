import { namesCreature, type DurationForm } from "./durations.ts";

/**
 * Whether an effect's form holds a change of the user's own, for the sheet swipe's guard
 * (docs/design/design-v1-sheet-swipe.md 4.5). A change is a field the user touched whose value now differs from the
 * baseline: the live effect, or in add mode the form as it opened. So another device's change to a field nobody touched
 * is never input, a cleared Counter is, and a field changed and changed back is not. Nor is a setting Save would not
 * send: one of a save that is off, or one the chosen Duration does not use.
 */
export function effectDirty(o: {
  touched: ReadonlySet<string>;
  values: Readonly<Record<string, unknown>>;
  base: Readonly<Record<string, unknown>>;
  /** The save fields, each tracked as `save.<name>` in `touched`. */
  save: Readonly<Record<string, unknown>>;
  baseSave: Readonly<Record<string, unknown>>;
  /** Whether Duration was touched, and its form against the form it opens on. */
  durationEdited: boolean;
  form: DurationForm;
  baseForm: DurationForm;
}): boolean {
  return (
    Object.keys(o.values).some((field) => o.touched.has(field) && o.values[field] !== o.base[field]) ||
    ((o.save.on === true || o.baseSave.on === true) && Object.keys(o.save).some((field) => o.touched.has(`save.${field}`) && o.save[field] !== o.baseSave[field])) ||
    (o.durationEdited && chosen(o.form) !== chosen(o.baseForm))
  );
}

/** The Duration form's mode and the fields that mode reads, the rest left out. A length is compared as typed, so one not yet a time span still counts. */
function chosen(form: DurationForm): string {
  const { mode } = form;
  return JSON.stringify([
    mode,
    mode === "rounds" ? form.rounds : null,
    namesCreature(mode) ? form.anchorKey : null,
    mode === "spanOther" ? [form.length, form.unit] : null,
  ]);
}
