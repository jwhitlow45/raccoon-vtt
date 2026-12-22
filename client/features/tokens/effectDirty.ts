/**
 * Whether an effect's form holds a change of the user's own, for the sheet swipe's guard
 * (docs/design/design-v1-sheet-swipe.md 4.5). A change is a field the user touched whose value now differs from the
 * baseline: the live effect, or in add mode the form as it opened. So another device's change to a field nobody touched
 * is never input, a cleared Counter is, and a field changed and changed back is not.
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
  form: unknown;
  baseForm: unknown;
}): boolean {
  return (
    Object.keys(o.values).some((field) => o.touched.has(field) && o.values[field] !== o.base[field]) ||
    Object.keys(o.save).some((field) => o.touched.has(`save.${field}`) && o.save[field] !== o.baseSave[field]) ||
    (o.durationEdited && JSON.stringify(o.form) !== JSON.stringify(o.baseForm))
  );
}
