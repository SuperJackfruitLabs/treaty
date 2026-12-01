/**
 * The links the decision cards carry (charter 2026-12-01, proposed): a gate's run and what it linked,
 * for reference only, and the console links on a permission and a turn. Each test fails when the
 * guard it names is reverted.
 */

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  deepLinkField,
  GATE_REFERENCES_BYTES,
  GATE_REFERENCES_MAX,
  isSafeHttpsLink,
  SAFE_HTTPS_LINK_PATTERN,
  gateOptionsV2,
  gateProseBody,
  gateReferencesV2,
  gateV2Content,
  permissionV2Content,
  REFERENCE_URL_MAX,
  type GatePendingDelivery,
  type HarnessPermission,
} from "../src/index.ts";

const gate = (
  over: Partial<GatePendingDelivery> = {},
): GatePendingDelivery => ({
  event: "gate.pending",
  boardId: "brd_1",
  cardId: "crd_1",
  gateId: "gate_1",
  stageKey: "review",
  returnStageKey: "draft",
  cardTitle: "Ship it",
  producedBy: "agt_1",
  options: [
    { id: "approve", label: "Approve" },
    { id: "request_changes", label: "Request changes" },
    { id: "reject", label: "Reject" },
  ],
  ts: "2030-01-01T00:00:00Z",
  ...over,
});

const subject = {
  id: "sub_1",
  digest: "sha256:1",
  schema: "x-post/v1",
  revision: 1,
  expiresAt: null,
  preview: [{ type: "text", label: "Post", text: "Hello" }],
  previewComplete: true,
};

const pr = {
  title: "Fix the login redirect",
  url: "https://github.com/acme/app/pull/42",
  provider: "github",
  sourceType: "pull_request",
  externalId: "acme/app#42",
};
const item = {
  title: "Release evidence",
  url: "https://app.superlibrary.dev/a/itm_0123456789abcdef/v/3",
  provider: "superlibrary",
  sourceType: "artifact",
  externalId: "itm_0123456789abcdef",
  version: "3",
};

/** What a value costs in an event: its JSON encoding, in UTF-8 bytes. */
const size = (v: unknown) => new TextEncoder().encode(JSON.stringify(v)).length;

/** The ids of the options a gate offers. */
const ids = (d: GatePendingDelivery) => gateOptionsV2(d).map((o) => o.id);

/** A gate.v2's prose body. */
const bodyOf = (content: Record<string, unknown>): string =>
  typeof content.body === "string" ? content.body : "";

/** Whatever a board sent; the type says nothing about it. */
const withReferences = (references: unknown, over = {}) =>
  Object.assign(gate(over), { references });

/**
 * Links whose written host is not the host a browser opens, or that read as something else. The
 * same list SuperMessage's `safe_url` refuses (supermessage#216): every one must be refused.
 */
const MISLEADING = [
  "https:///evil.example/x",
  "https:////evil.example",
  "https://docs.example.com@evil.example/x",
  "https://user:pass@docs.example.com/x",
  "https://@docs.example.com/x",
  "https://docs.example.com\\@evil.example/x",
  "https://docs.example.com\\evil.example",
  "https://docs.example.com%E3%80%82evil.example/x",
  "https://2130706433/",
  "https://0x7f.1/",
  "https://127.1/",
  "https://192.168.0.1/",
  "https://[::ffff:127.0.0.1]/",
  "https://\u0430pple.com/",
  "https://xn--pple-43d.com\u3002evil.example/",
  "https://a,b.example/",
  "https://a_b.example/",
  "https://a.example/\u202Egnp.exe",
  "https://a.example/a b",
  "https://a.example/<script>",
  "https://a.example/\u0007",
  "https://a.example:99999/",
  "https://a.example:/x",
  "HTTPS://a.example/",
  "https://",
  "http://a.example/",
  "javascript:alert(1)",
];

describe("a link this package carries", () => {
  test("is https, ASCII, and opens the host it shows", () => {
    for (const ok of [
      "https://a.example",
      "https://a.example/",
      "https://Docs.Example.com/Path?q=1#frag",
      "https://a.example:8443/x",
      "https://a.example/a@b/c",
      "https://xn--pple-43d.com/",
      "https://[2001:db8::1]/x",
      "https://a.example/%E2%80%AE",
      "https://a.example/{|}^~`",
    ])
      expect([ok, isSafeHttpsLink(ok)]).toEqual([ok, true]);
    for (const bad of MISLEADING)
      expect([bad, isSafeHttpsLink(bad)]).toEqual([bad, false]);
    expect(isSafeHttpsLink(`https://a.example/${"x".repeat(2_048)}`)).toBe(
      false,
    );
  });

  test("is described by the same pattern in every schema that carries one", () => {
    const root = join(import.meta.dir, "../../..");
    // A JSON pointer's value out of a schema file, read without trusting its shape.
    const at = (f: string, path: string[]): unknown =>
      path.reduce<unknown>(
        (v, k) =>
          typeof v === "object" && v !== null ? Reflect.get(v, k) : undefined,
        JSON.parse(readFileSync(join(root, "schemas/matrix", f), "utf8")),
      );
    const patterns = [
      at("dev.superpipeline.gate.v2.json", [
        "$defs",
        "reference",
        "properties",
        "url",
        "pattern",
      ]),
      at("dev.agentpod.permission.v2.json", [
        "properties",
        "deep_link",
        "pattern",
      ]),
      at("dev.agentpod.turn.v1.json", ["properties", "deep_link", "pattern"]),
    ];
    expect(patterns).toEqual(Array(3).fill(SAFE_HTTPS_LINK_PATTERN));
    // The pattern alone refuses every misleading link a schema can see: all but the IPv6 literal a
    // browser rewrites, which only the builder's parse catches.
    const re = new RegExp(SAFE_HTTPS_LINK_PATTERN, "u");
    expect(MISLEADING.filter((u) => re.test(u))).toEqual([
      "https://[::ffff:127.0.0.1]/",
      "https://a.example:99999/",
    ]);
  });
});

describe("a gate's references", () => {
  test("ride on gate.v2 as the board sent them, renamed to the wire's words", () => {
    expect(gateV2Content(gate({ references: [pr, item] })).references).toEqual([
      {
        url: pr.url,
        label: pr.title,
        provider: "github",
        kind: "pull_request",
        external_id: "acme/app#42",
      },
      {
        url: item.url,
        label: item.title,
        provider: "superlibrary",
        kind: "artifact",
        external_id: "itm_0123456789abcdef",
        version: "3",
      },
    ]);
  });

  test("are absent when the board sent no list, and an empty list when the run linked nothing", () => {
    for (const references of [undefined, null, "x", 7, { url: pr.url }])
      expect(gateV2Content(withReferences(references))).not.toHaveProperty(
        "references",
      );
    expect(gateV2Content(gate({ references: [] })).references).toEqual([]);
    expect(gateV2Content(gate({ references: [] }))).not.toHaveProperty(
      "references_omitted",
    );
  });

  test("carry only an https address with a host, and count what they leave out", () => {
    const carried = gateReferencesV2([
      { title: "plain", url: "http://example.com/a" },
      { title: "script", url: "javascript:alert(1)" },
      { title: "no host", url: "https://:443/path" },
      { title: "spaces", url: "https://a.example/b c" },
      null,
      { title: "no url" },
      pr,
    ]);
    expect(carried?.references.map((r) => r.url)).toEqual([pr.url]);
    expect(carried?.omitted).toBe(6);
    // Every misleading link is left out and counted, never carried.
    const misleading = gateReferencesV2(
      MISLEADING.map((url) => ({ title: "t", url })),
    );
    expect(misleading).toEqual({ references: [], omitted: MISLEADING.length });
    expect(
      gateV2Content(withReferences([{ url: "http://example.com/a" }, pr])),
    ).toMatchObject({ references_omitted: 1 });
  });

  test("never cut a URL: one too long is left out whole", () => {
    const long = `https://a.example/${"x".repeat(REFERENCE_URL_MAX)}`;
    const carried = gateReferencesV2([{ title: "long", url: long }, pr]);
    expect(carried?.references.map((r) => r.url)).toEqual([pr.url]);
    expect(carried?.omitted).toBe(1);
  });

  test("are bounded by count and by bytes, keeping a prefix in the board's order", () => {
    const many = Array.from({ length: 15 }, (_, n) => ({
      title: `Link ${n}`,
      url: `https://a.example/${n}`,
    }));
    const carried = gateReferencesV2(many);
    expect(carried?.references).toHaveLength(GATE_REFERENCES_MAX);
    expect(carried?.references[0]?.label).toBe("Link 0");
    expect(carried?.omitted).toBe(15 - GATE_REFERENCES_MAX);

    // References with long URLs outgrow the byte budget before the count: the list carried fits
    // it, and the next one would not have.
    const big = Array.from({ length: 6 }, (_, n) => ({
      title: `Big ${n}`,
      url: `https://a.example/${n}/${"y".repeat(400)}`,
    }));
    const bounded = gateReferencesV2(big);
    const kept = bounded?.references ?? [];
    expect(kept.length).toBeGreaterThan(0);
    expect(kept.length).toBeLessThan(6);
    expect(kept.reduce((n, r) => n + size(r), 0)).toBeLessThanOrEqual(
      GATE_REFERENCES_BYTES,
    );
    expect(bounded?.omitted).toBe(6 - kept.length);
    expect(kept.map((r) => r.label)).toEqual(
      big.slice(0, kept.length).map((r) => r.title),
    );
  });

  test("keep the first of a repeated URL, without counting the repeat as lost", () => {
    const carried = gateReferencesV2([pr, { ...pr, title: "again" }]);
    expect(carried?.references.map((r) => r.label)).toEqual([pr.title]);
    expect(carried?.omitted).toBe(0);
  });

  test("label a reference by its URL when it has no title, on one line, cut as display text", () => {
    const [untitled, multiline, long] =
      gateReferencesV2([
        { title: null, url: "https://a.example/1" },
        { title: "two\n  lines", url: "https://a.example/2" },
        { title: "t".repeat(500), url: "https://a.example/3" },
      ])?.references ?? [];
    expect(untitled?.label).toBe("https://a.example/1");
    expect(multiline?.label).toBe("two lines");
    expect(long?.label).toHaveLength(200);
    expect(long?.label.endsWith("…")).toBe(true);
  });

  test("cut a label without splitting a surrogate pair", () => {
    const [r] =
      gateReferencesV2([
        { title: `${"a".repeat(198)}😀 and more`, url: "https://a.example/1" },
      ])?.references ?? [];
    expect(r?.label).toBe(`${"a".repeat(198)}…`);
    expect(r?.label.isWellFormed()).toBe(true);
  });

  test("strip control and format characters from a label, bidi overrides among them", () => {
    const [mixed, onlyBidi, separated] =
      gateReferencesV2([
        {
          title: "a\u202Eb\u2066c\u200Fd\u0007e\u200Bf\u2069g\u202Ah\u200Ei",
          url: "https://a.example/1",
        },
        { title: "\u202E\u2067", url: "https://a.example/2" },
        { title: "one\u2028two\u2029three", url: "https://a.example/3" },
      ])?.references ?? [];
    expect(mixed?.label).toBe("abcdefghi");
    expect(onlyBidi?.label).toBe("https://a.example/2");
    expect(separated?.label).toBe("one two three");
  });

  test("fall back to the generic provider and kind, and drop an id or version that is not a token", () => {
    const [r] =
      gateReferencesV2([
        {
          title: "x",
          url: "https://a.example/x",
          provider: "Not A Key",
          sourceType: 7,
          externalId: "has space",
          version: "",
        },
      ])?.references ?? [];
    expect(r).toEqual({
      url: "https://a.example/x",
      label: "x",
      provider: "url",
      kind: "url",
    });
  });

  test("never decide whether an approval is offered", () => {
    // A subject-bound gate whose preview is complete offers its approvals with or without links,
    // and one whose preview is incomplete offers none, links or not.
    const bound = { approvalSubject: subject };
    expect(ids(gate({ ...bound, references: [pr] }))).toEqual(ids(gate(bound)));
    const cut = { approvalSubject: { ...subject, previewComplete: false } };
    expect(
      gateV2Content(gate({ ...cut, references: [pr] })).subject,
    ).toMatchObject({ preview_complete: false });
  });
});

describe("a subject-bound gate's prose", () => {
  test("says how many links the run made after the preview, outside what is approved, and lists none", () => {
    const body = bodyOf(
      gateV2Content(
        gate({ approvalSubject: subject, references: [pr, item] }),
        "https://superpipeline.dev/b/brd_1/c/crd_1",
      ),
    );
    expect(body).toBe(
      [
        'Approval needed — "Ship it" at stage `review`.',
        "Post:\n```\nHello\n```",
        "For reference, not part of what is approved: this run linked 2 pages, listed on the card.",
        "[Open the card](https://superpipeline.dev/b/brd_1/c/crd_1)",
      ].join("\n\n"),
    );
    expect(body).not.toContain(pr.url);
  });

  test("counts the links it could not carry too", () => {
    const body = bodyOf(
      gateV2Content(
        withReferences([pr, { url: "http://example.com" }], {
          approvalSubject: subject,
        }),
      ),
    );
    expect(body).toContain("this run linked 2 pages, listed on the card.");
    const one = bodyOf(
      gateV2Content(gate({ approvalSubject: subject, references: [pr] })),
    );
    expect(one).toContain("this run linked 1 page, listed on the card.");
  });

  test("is unchanged for a run that linked nothing, or a board that sent no list", () => {
    const before = gateV2Content(gate({ approvalSubject: subject })).body;
    expect(
      gateV2Content(gate({ approvalSubject: subject, references: [] })).body,
    ).toBe(before);
    expect(before).not.toContain("For reference");
  });

  test("says the same after a choice of variants", () => {
    const body = bodyOf(
      gateV2Content(
        gate({
          approvalSubject: { variants: [{ id: "a", label: "Short", subject }] },
          references: [pr],
        }),
      ),
    );
    expect(body).toContain(
      "For reference, not part of what is approved: this run linked 1 page, listed on the card.\n\nTo choose,",
    );
  });

  test("of a gate bound to no subject keeps the list it has always had", () => {
    const d = gate({ references: [pr] });
    expect(gateV2Content(d).body).toBe(gateProseBody(d));
  });
});

describe("a gate's run", () => {
  test("rides as run_id when the board said which run opened the gate", () => {
    expect(gateV2Content(gate({ runId: "run_12" })).run_id).toBe("run_12");
  });

  test("is absent for a gate no run opened, and for anything that is not a run id", () => {
    for (const runId of [
      undefined,
      null,
      "",
      " ",
      "run 12",
      12,
      "r".repeat(201),
    ])
      expect(gateV2Content(gate({ runId }))).not.toHaveProperty("run_id");
  });
});

describe("a console link", () => {
  test("is carried only when it is an https address with a host, never cut", () => {
    const ok = "https://console.agentpod.dev/sessions/ses_1";
    expect(deepLinkField(ok)).toEqual({ deep_link: ok });
    for (const bad of [
      undefined,
      null,
      "",
      "http://console.agentpod.dev/sessions/ses_1",
      "javascript:alert(1)",
      "https://:443/sessions/ses_1",
      "https://console.agentpod.dev/a b",
      `https://console.agentpod.dev/${"x".repeat(2_048)}`,
      7,
      ...MISLEADING,
    ])
      expect(deepLinkField(bad)).toEqual({});
  });

  test("rides on permission.v2 as deep_link, and is absent when the hub has none", () => {
    const p: HarnessPermission = {
      requestId: "acps_1:4",
      sessionId: "acps_1",
      requestSeq: 4,
      title: "Run the tests",
      toolKind: "execute",
      options: [{ id: "allow", label: "Allow", meaning: "approve" }],
      subject: {
        id: "acps_1:4",
        digest: "c0ffee",
        schema: "harness-permission/v1",
        revision: 1,
        expires_at: null,
        preview: [{ type: "text", text: "bun test" }],
        preview_complete: true,
      },
      expiresAt: new Date("2030-01-01T00:30:00Z"),
    };
    const link = "https://console.agentpod.dev/sessions/ses_1";
    expect(permissionV2Content({ ...p, deepLink: link }).deep_link).toBe(link);
    expect(permissionV2Content(p)).not.toHaveProperty("deep_link");
    expect(
      permissionV2Content({ ...p, deepLink: "http://console.agentpod.dev/x" }),
    ).not.toHaveProperty("deep_link");
  });
});
