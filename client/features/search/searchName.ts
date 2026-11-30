/**
 * The top bar Search's accessible name: its field form shows "Search" and the
 * key, so the name does too, which lets a speech input user say what they see.
 * The icon form shows neither, and a screen with no keyboard has no key.
 */
export function searchButtonName(name: string, form: "field" | "icon", keycap: string | null): string {
  return form === "field" && keycap !== null ? `${name} ${keycap}` : name;
}
