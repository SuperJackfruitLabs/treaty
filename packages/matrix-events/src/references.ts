/**
 * What the run that opened a gate linked: a pull request, a SuperLibrary item, any other page. The
 * structured half of the list the gate's prose has carried since the board began sending it.
 *
 * charter → `decisions/2026-12-01-a-gate-carries-its-run-and-what-it-linked.md` (proposed). The
 * references are **for reference only**: an approval approves the gate's stage, or its subject when
 * it has one (whose digest is the binding), never what a link points at. A link's target can change
 * after anyone approves, so nothing here may be read as approved, and nothing here decides whether
 * an approving option is offered.
 *
 * Pure; no database and no Matrix. Every field comes off the network, so each is re-checked here. A
 * reference that cannot be carried whole is left out and counted, never cut: a shortened URL is a
 * different address.
 */

import { isHttpsUrl } from "./safe-url.ts";

/** At most this many references ride on a gate.v2; the board's list is in its order, oldest first. */
export const GATE_REFERENCES_MAX = 10;
/** The longest URL carried. Longer is left out, never cut. */
export const REFERENCE_URL_MAX = 2_048;
/** A label is display text: one line, cut to this many characters. */
const LABEL_MAX = 200;
/** An external id or a version: an opaque token, carried whole or not at all. */
const TOKEN_MAX = 200;
/**
 * The whole list's budget, in UTF-8 bytes of its JSON-encoded strings. The list rides twice on a
 * subject-bound gate (in `references` and in the prose), beside a preview that may already fill
 * 32,000 bytes of a 64 KiB event; this keeps the sum under Matrix's limit after Megolm's base64.
 */
const REFERENCES_TOTAL_BYTES = 3_000;
/** A provider or kind: SuperPipeline's registry keys and source types are this shape. */
const KEY = /^[a-z][a-z0-9_]{0,39}$/;

/** One reference as it rides on the Matrix wire. */
export interface GateReferenceV2 {
  /** An absolute `https://` address with a host, never cut. */
  url: string;
  /** What to call it: the board's title, or the URL when it has none. One line. */
  label: string;
  /** Where it lives: SuperPipeline's provider key (`superlibrary`, `github`, `forge`, …, `url`). */
  provider: string;
  /** What it is there: SuperPipeline's source type (`pull_request`, `artifact`, …, `url`). */
  kind: string;
  /** The provider's id for it, such as `acme/app#42` or `itm_…`, when the board knows one. */
  external_id?: string;
  /**
   * The fixed version the URL names, when it names one (a SuperLibrary item's `/v/<n>`, a commit's
   * sha). Absent means the target may change. Either way the reference is not approved.
   */
  version?: string;
}

/** The references a gate.v2 carries, and how many the board sent that could not be carried. */
export interface GateReferencesV2 {
  references: GateReferenceV2[];
  /** How many references were left out here: not https, too long, malformed, or past the bounds. */
  omitted: number;
}

const utf8 = new TextEncoder();
const jsonBytes = (v: string): number => utf8.encode(JSON.stringify(v)).length;

const field = (v: object, k: string): unknown => Reflect.get(v, k);
const isRecord = (v: unknown): v is object =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const token = (v: unknown): string | undefined =>
  typeof v === "string" &&
  v.length > 0 &&
  v.length <= TOKEN_MAX &&
  !/\s/.test(v)
    ? v
    : undefined;
const key = (v: unknown): string | undefined =>
  typeof v === "string" && KEY.test(v) ? v : undefined;
const oneLine = (v: string): string => v.replace(/\s+/g, " ").trim();
const cutLabel = (v: string): string =>
  v.length > LABEL_MAX ? `${v.slice(0, LABEL_MAX - 1)}…` : v;

/** One reference off the board's push, or null when it cannot be carried whole. */
function referenceV2(raw: unknown): GateReferenceV2 | null {
  if (!isRecord(raw)) return null;
  const url = field(raw, "url");
  if (typeof url !== "string" || url.length > REFERENCE_URL_MAX) return null;
  if (!isHttpsUrl(url)) return null;
  const title = field(raw, "title");
  const named = typeof title === "string" ? oneLine(title) : "";
  // A provider or kind the board did not say, or said in a shape no registry key has, is the
  // generic one: the board's own fallback for a link it does not recognise.
  const provider = key(field(raw, "provider")) ?? "url";
  const kind = key(field(raw, "sourceType")) ?? "url";
  const externalId = token(field(raw, "externalId"));
  const version = token(field(raw, "version"));
  return {
    url,
    label: cutLabel(named || url),
    provider,
    kind,
    ...(externalId ? { external_id: externalId } : {}),
    ...(version ? { version } : {}),
  };
}

const cost = (r: GateReferenceV2): number =>
  jsonBytes(r.url) +
  jsonBytes(r.label) +
  jsonBytes(r.external_id ?? "") +
  jsonBytes(r.version ?? "");

/**
 * The board's `references`, re-validated and bounded, or undefined when it sent no list (an older
 * board, or one on another version). An empty list is carried: the run linked nothing. A reference
 * repeating an earlier one's URL is dropped and not counted; any other that cannot be carried whole,
 * and every one past `GATE_REFERENCES_MAX` or the byte budget, is counted in `omitted`, so a client
 * never shows a shortened list as the whole of it. What is carried is always a prefix of what could
 * be, in the board's order.
 */
export function gateReferencesV2(raw: unknown): GateReferencesV2 | undefined {
  if (!Array.isArray(raw)) return undefined;
  const references: GateReferenceV2[] = [];
  const seen = new Set<string>();
  let omitted = 0;
  let used = 0;
  let full = false;
  for (const entry of raw) {
    const r = referenceV2(entry);
    if (!r) {
      omitted += 1;
      continue;
    }
    if (seen.has(r.url)) continue;
    seen.add(r.url);
    if (
      full ||
      references.length === GATE_REFERENCES_MAX ||
      used + cost(r) > REFERENCES_TOTAL_BYTES
    ) {
      full = true;
      omitted += 1;
      continue;
    }
    used += cost(r);
    references.push(r);
  }
  return { references, omitted };
}

/** The gate.v2 fields: `references` and, when any were left out, `references_omitted`. */
export function referencesField(raw: unknown): {
  references?: GateReferenceV2[];
  references_omitted?: number;
} {
  const carried = gateReferencesV2(raw);
  if (!carried) return {};
  return {
    references: carried.references,
    ...(carried.omitted > 0 ? { references_omitted: carried.omitted } : {}),
  };
}

/**
 * One reference as a markdown list item, or null when it has no http(s) link.
 *
 * Titles and URLs come from agents and people, so neither may steer the markdown: the title is
 * one line with `\`, `[` and `]` escaped, and the URL is percent-encoded wherever markdown would
 * read it (`(`, `)`, `[`, `]`, `<`, `>`, whitespace). Only http(s) is linked: a `javascript:` link
 * in a gate message would be one tap away for the person deciding.
 *
 * Moved from `gate.ts` unchanged; the prose of a gate bound to no subject still lists http links.
 */
export function referenceLine(r: unknown): string | null {
  if (typeof r !== "object" || r === null) return null;
  const { title, url } = r as { title?: unknown; url?: unknown };
  if (typeof url !== "string" || !/^https?:\/\//i.test(url)) return null;
  const href = url.replace(
    /[()[\]<>\s]/g,
    (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0"),
  );
  const raw = typeof title === "string" && title.trim() ? title : url;
  const text = raw
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[\\[\]]/g, (c) => `\\${c}`);
  return `- [${text}](${href})`;
}

/**
 * The paragraph a subject-bound or variant gate's prose ends its preview with: the carried
 * references, said to be outside what is approved. Empty when there are none to show, so a gate
 * whose run linked nothing reads exactly as before.
 */
export function referencesParagraph(
  carried: GateReferencesV2 | undefined,
): string {
  if (!carried) return "";
  const lines = carried.references.flatMap((r) => {
    const line = referenceLine({ title: r.label, url: r.url });
    return line ? [line] : [];
  });
  if (carried.omitted > 0)
    lines.push(
      `- ${lines.length ? "and " : ""}${carried.omitted} more on the card`,
    );
  if (lines.length === 0) return "";
  return `For reference — not part of what is approved:\n${lines.join("\n")}`;
}
