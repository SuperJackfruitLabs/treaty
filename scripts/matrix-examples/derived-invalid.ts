/** The invalid cases derived from a valid one by breaking one rule. */

import type { Examples } from "./types.ts";

/**
 * Invalid cases made from a valid one by breaking one rule, for the rules no source case breaks.
 * Taken from the first valid case that has what the rule is about, so they track the builders.
 */
export function derivedInvalid(out: Examples): void {
  const bad = (type: string, why: string, body: unknown) =>
    (out[type] ??= { valid: {}, invalid: [] }).invalid.push({
      why,
      refusedBy: "schema",
      body,
    });
  const firstValid = (
    type: string,
    has: (c: Record<string, unknown>) => boolean,
  ): Record<string, unknown> => {
    const found = Object.values(out[type]?.valid ?? {}).find(
      (c): c is Record<string, unknown> =>
        typeof c === "object" &&
        c !== null &&
        has(c as Record<string, unknown>),
    );
    if (!found) throw new Error(`no valid ${type} case to derive from`);
    return found;
  };
  const subjectOf = (c: Record<string, unknown>) =>
    typeof c.subject === "object" && c.subject !== null
      ? (c.subject as Record<string, unknown>)
      : null;

  for (const type of [
    "dev.superpipeline.gate.v2",
    "dev.superpipeline.question.v2",
    "dev.superpipeline.delivery.v2",
    "dev.agentpod.permission.v2",
  ]) {
    const c = firstValid(
      type,
      (v) => typeof subjectOf(v)?.revision === "number",
    );
    bad(type, "a subject revision that is not a whole number", {
      ...c,
      subject: { ...subjectOf(c), revision: 1.5 },
    });
  }

  // `subject.expires_at` is RFC 3339 with seconds and an offset. The first four are refused by
  // `format` and the pattern alike; the next three only by the pattern (a validator's date-time
  // format allows them); the last only by `format` (the pattern cannot count a month's days).
  const looseExpiries: Array<[string, string]> = [
    ["2030-01-02", "an expiry that is a date only"],
    ["Jan 2 2030", "an expiry written as a person would"],
    ["2030-01-02T03:04:05", "an expiry with no offset"],
    ["2030-01-02T03:04Z", "an expiry with no seconds"],
    ["2030-01-02 03:04:05Z", "an expiry with a space for the T"],
    ["2030-01-02T03:04:05+0530", "an expiry whose offset has no colon"],
    ["2030-01-02t03:04:05z", "an expiry in lower case"],
    ["2030-02-30T03:04:05Z", "an expiry on a day the month does not have"],
  ];
  for (const type of [
    "dev.superpipeline.gate.v2",
    "dev.superpipeline.question.v2",
    "dev.superpipeline.delivery.v2",
    "dev.agentpod.permission.v2",
  ]) {
    const c = firstValid(
      type,
      (v) => typeof subjectOf(v)?.expires_at === "string",
    );
    for (const [expires_at, why] of looseExpiries)
      bad(type, why, { ...c, subject: { ...subjectOf(c), expires_at } });
  }

  for (const type of [
    "dev.superpipeline.gate.v2",
    "dev.superpipeline.attention.v2",
    "dev.agentpod.permission.v2",
    "dev.superpipeline.question.v2",
  ]) {
    const c = firstValid(
      type,
      (v) =>
        Array.isArray(v.options) && v.options.length > 0 && !("free_text" in v),
    );
    bad(type, "no options: nothing to answer with", { ...c, options: [] });
  }

  // A gate's references (charter 2026-12-01): https only and never cut, ten at most, each named,
  // and a count of what was left out only when something was.
  const linked = firstValid(
    "dev.superpipeline.gate.v2",
    (v) => Array.isArray(v.references) && v.references.length > 0,
  );
  const firstRef: unknown = Array.isArray(linked.references)
    ? linked.references[0]
    : undefined;
  if (typeof firstRef !== "object" || firstRef === null)
    throw new Error("no reference to derive from");
  const ref: Record<string, unknown> = { ...firstRef };
  const refsBad: Array<[string, unknown]> = [
    ["a reference that is not https", [{ ...ref, url: "http://a.example/x" }]],
    ["a reference that is a script", [{ ...ref, url: "javascript:alert(1)" }]],
    [
      "a reference longer than 2048 characters",
      [{ ...ref, url: `https://a.example/${"x".repeat(2_048)}` }],
    ],
    ["a reference with no label", [{ ...ref, label: "" }]],
    [
      "a reference whose provider is not a key",
      [{ ...ref, provider: "Forge Server" }],
    ],
    [
      "a reference with no kind",
      [Object.fromEntries(Object.entries(ref).filter(([k]) => k !== "kind"))],
    ],
    ["a version with a space in it", [{ ...ref, version: "v 3" }]],
    [
      "eleven references, over the cap of ten",
      Array.from({ length: 11 }, (_, n) => ({
        ...ref,
        url: `https://a.example/${n}`,
      })),
    ],
    ["references that are not a list", ref],
  ];
  for (const [why, references] of refsBad)
    bad("dev.superpipeline.gate.v2", why, { ...linked, references });
  bad(
    "dev.superpipeline.gate.v2",
    "references_omitted of 0: absent when none were",
    {
      ...linked,
      references_omitted: 0,
    },
  );
  bad("dev.superpipeline.gate.v2", "a run id that is blank", {
    ...linked,
    run_id: "",
  });
  (out["dev.superpipeline.gate.v2"] ??= {
    valid: {},
    invalid: [],
  }).invalid.push({
    why: "the same reference twice",
    refusedBy: "unique",
    body: { ...linked, references: [ref, ref] },
  });

  // An approval request with no card is bound to one of the two hosted subjects, nothing else.
  const access = firstValid(
    "dev.superpipeline.question.v2",
    (v) => subjectOf(v)?.schema === "access-request/v1",
  );
  bad(
    "dev.superpipeline.question.v2",
    "an access request whose subject is of another schema, other/v1",
    { ...access, subject: { ...subjectOf(access), schema: "other/v1" } },
  );

  const consoleLinked = firstValid(
    "dev.agentpod.permission.v2",
    (v) => typeof v.deep_link === "string",
  );
  bad("dev.agentpod.permission.v2", "a console link that is not https", {
    ...consoleLinked,
    deep_link: "http://console.agentpod.dev/sessions/ses_7c1f",
  });
  bad("dev.agentpod.permission.v2", "a console link that is a script", {
    ...consoleLinked,
    deep_link: "javascript:alert(1)",
  });

  const permission = firstValid(
    "dev.agentpod.permission.v2",
    (v) => Array.isArray(v.options) && v.options.length > 0,
  );
  const option = (permission.options as unknown[])[0] as Record<
    string,
    unknown
  >;
  bad(
    "dev.agentpod.permission.v2",
    "twenty-one options: more than any decision card carries",
    {
      ...permission,
      options: Array.from({ length: 21 }, (_, n) => ({
        ...option,
        id: `o${n}`,
      })),
    },
  );
}
