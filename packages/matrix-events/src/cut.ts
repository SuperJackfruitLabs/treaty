/**
 * Cutting display text to a bound. Pure.
 *
 * A bound is counted in UTF-16 code units, as `String.length` counts. A cut that lands between the
 * two halves of a surrogate pair would leave a lone high surrogate, which is not valid Unicode: a
 * strict JSON encoder or a Rust `String` refuses it, and a renderer draws a replacement character.
 * So the cut steps back one unit when it would split a pair.
 */

/** `v` cut to at most `max` code units, ending in "…" when cut; never splits a surrogate pair. */
export function cutText(v: string, max: number): string {
  if (v.length <= max) return v;
  let end = max - 1;
  const last = v.charCodeAt(end - 1);
  if (last >= 0xd800 && last <= 0xdbff) end -= 1;
  return `${v.slice(0, end)}…`;
}
