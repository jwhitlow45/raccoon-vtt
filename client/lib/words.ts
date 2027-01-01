/** "Thorn", "Thorn and Bree", "Thorn, Bree and Mira", and nothing for none. */
export function listWords(items: readonly string[]): string {
  return items.length <= 1 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}

/** "1 door", "2 doors". */
export function counted(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** What was typed, trimmed, with a minus sign or the dash a phone writes for one as the plain "-". */
export function plainMinus(text: string): string {
  return text.trim().replace(/[\u2212\u2013]/g, "-");
}
