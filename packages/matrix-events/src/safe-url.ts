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

/** The longest link carried as a `deep_link` or a reference. Longer is left out, never cut. */
export const DEEP_LINK_MAX = 2_048;

/**
 * The address a link may have, as a JSON Schema `pattern` (ECMA-262, `u` flag): `https://`, then a
 * host written plainly (a domain of letters, digits, dots and hyphens whose last label starts with a
 * letter, or a bracketed IPv6 literal), an optional port, and printable ASCII after it with no `<`,
 * `>` or backslash. No userinfo, no percent-encoding or Unicode in the host, no numeric IPv4.
 *
 * The three schemas that carry a link added since treaty v0.0.25 (a gate's `references[].url`,
 * permission.v2's and turn.v1's `deep_link`) state exactly this string; a test holds them to it.
 */
export const SAFE_HTTPS_LINK_PATTERN =
  "^https://(([A-Za-z0-9-]+\\.)*[A-Za-z][A-Za-z0-9-]*|\\[[0-9A-Fa-f:.]+\\])(:[0-9]{1,5})?([/?#][!-;=?-\\[\\]-~]*)?$";
const SAFE_HTTPS_LINK = new RegExp(SAFE_HTTPS_LINK_PATTERN, "u");

/**
 * Is this a link a person can be shown and sent to: one whose host, as written, is the host a
 * browser opens? SuperMessage's `safe_url` rule (supermessage#216), and one step stricter (no
 * numeric IPv4, `https` in lower case):
 *
 * - printable ASCII only, no backslash (WHATWG reads it as `/`, RFC 3986 does not), at most 2048;
 * - the authority, up to the first `/`, `?` or `#`, is non-empty and has no `@`;
 * - the written host (port stripped, an IPv6 literal kept in brackets) matches the pattern above
 *   and, lower-cased, is exactly the hostname the URL parser gives.
 *
 * That refuses an empty authority a parser fills from the path (`https:///evil.example`),
 * credentials before the host, a percent-encoded or IDNA-mapped host
 * (`docs.example.com%E3%80%82evil.example`), IPv4 shorthand (`2130706433`, `0x7f.1`), a rewritten
 * IPv6 literal, `a,b` and `a_b` hosts, and any bidi or control character anywhere.
 *
 * Not `isHttpsUrl`, which released fields (a check's `url`, a typed `url` answer) still use:
 * narrowing it would refuse links and answers carriers accept today. That is its own change.
 */
export function isSafeHttpsLink(v: unknown): v is string {
  if (typeof v !== "string" || v.length > DEEP_LINK_MAX) return false;
  if (!SAFE_HTTPS_LINK.test(v)) return false;
  const authority = v.slice("https://".length).split(/[/?#]/, 1)[0] ?? "";
  if (authority === "" || authority.includes("@")) return false;
  const written = authority.startsWith("[")
    ? authority.slice(0, authority.indexOf("]") + 1)
    : authority.replace(/:[0-9]*$/, "");
  try {
    const u = new URL(v);
    return (
      u.protocol === "https:" &&
      u.username === "" &&
      u.password === "" &&
      u.hostname === written.toLowerCase()
    );
  } catch {
    return false;
  }
}

/**
 * `{ deep_link }` when `v` is a link `isSafeHttpsLink` accepts; nothing otherwise. A link that fails
 * is left out rather than cut or rewritten: a shortened URL is a different address, and an `http:`,
 * script or misleading link must never reach a button.
 */
export function deepLinkField(v: unknown): { deep_link?: string } {
  return isSafeHttpsLink(v) ? { deep_link: v } : {};
}
