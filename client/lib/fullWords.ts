/**
 * How much of what it may hold something takes, for a reader who never sees
 * a byte: "96% full", and past the limit "3% too large". Rounded away from
 * the limit, so one just under it never reads as full and one just over it
 * never as fitting.
 */
export function fullWords(bytes: number, limit: number): string {
  return bytes > limit ? `${Math.ceil(((bytes - limit) * 100) / limit)}% too large` : `${Math.floor((bytes * 100) / limit)}% full`;
}
