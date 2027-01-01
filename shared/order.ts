/**
 * The order of ids, keys and other stored text: by UTF-16 code units, so
 * every device and the server agree. A state's collections lose the order
 * of their keys in a jsonb round trip, so whatever writes while it walks
 * one goes by id, and a replay writes the same keys in the same order.
 * `localeCompare` is only for names a person reads in a list, since it
 * follows each machine's language.
 */
export function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function compareById(a: { readonly id: string }, b: { readonly id: string }): number {
  return compareText(a.id, b.id);
}

/** A copy of the items in the order of their ids. */
export function sortedById<T extends { readonly id: string }>(items: Iterable<T>): T[] {
  return [...items].sort(compareById);
}
