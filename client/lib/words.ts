/** What was typed, trimmed, with a minus sign or the dash a phone writes for one as the plain "-". */
export function plainMinus(text: string): string {
  return text.trim().replace(/[\u2212\u2013]/g, "-");
}
