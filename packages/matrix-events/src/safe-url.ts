/**
 * The one test of a link this hub carries into a room: an absolute `https://` address with a host.
 * Pure. Moved out of `gate-wire.ts`, which re-exports it, so the wires `gate-wire.ts` imports can
 * use it too without importing it back.
 */

/** Is this an absolute `https://` address with a host? */
export function isHttpsUrl(v: string): boolean {
  if (!/^https:\/\/[^\s<>]+$/.test(v)) return false;
  try {
    const u = new URL(v);
    return u.protocol === "https:" && u.hostname !== "";
  } catch {
    return false;
  }
}

/** The longest link carried as a `deep_link`. Longer is left out, never cut. */
export const DEEP_LINK_MAX = 2_048;

/**
 * `{ deep_link }` when `v` is an `https://` address with a host, no longer than `DEEP_LINK_MAX`;
 * nothing otherwise. A link that fails is left out rather than cut or rewritten: a shortened URL is
 * a different address, and an `http:` or script link must never reach a button.
 */
export function deepLinkField(v: unknown): { deep_link?: string } {
  return typeof v === "string" && v.length <= DEEP_LINK_MAX && isHttpsUrl(v)
    ? { deep_link: v }
    : {};
}
