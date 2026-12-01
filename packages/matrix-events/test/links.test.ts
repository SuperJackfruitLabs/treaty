/**
 * The links the decision cards carry (charter 2026-12-01, proposed): a gate's run and what it linked,
 * for reference only, and the console links on a permission and a turn. Each test fails when the
 * guard it names is reverted.
 */

import { describe, expect, test } from "bun:test";
import {
  deepLinkField,
  GATE_REFERENCES_MAX,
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

/** The ids of the options a gate offers. */
const ids = (d: GatePendingDelivery) => gateOptionsV2(d).map((o) => o.id);

/** A gate.v2's prose body. */
const bodyOf = (content: Record<string, unknown>): string =>
  typeof content.body === "string" ? content.body : "";

/** Whatever a board sent; the type says nothing about it. */
const withReferences = (references: unknown, over = {}) =>
  Object.assign(gate(over), { references });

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

    // Four references whose URLs are near the limit outgrow the byte budget before the count.
    const big = Array.from({ length: 4 }, (_, n) => ({
      title: `Big ${n}`,
      url: `https://a.example/${n}/${"y".repeat(1_000)}`,
    }));
    const bounded = gateReferencesV2(big);
    expect(bounded?.references.map((r) => r.label)).toEqual(["Big 0", "Big 1"]);
    expect(bounded?.omitted).toBe(2);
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
  test("lists what the run linked after the preview, said to be outside what is approved", () => {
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
        `For reference — not part of what is approved:\n- [${pr.title}](${pr.url})\n- [${item.title}](${item.url})`,
        "[Open the card](https://superpipeline.dev/b/brd_1/c/crd_1)",
      ].join("\n\n"),
    );
  });

  test("says how many more are on the card when some were left out", () => {
    const body = bodyOf(
      gateV2Content(
        withReferences([pr, { url: "http://example.com" }], {
          approvalSubject: subject,
        }),
      ),
    );
    expect(body).toContain(
      `- [${pr.title}](${pr.url})\n- and 1 more on the card`,
    );
  });

  test("is unchanged for a run that linked nothing, or a board that sent no list", () => {
    const before = gateV2Content(gate({ approvalSubject: subject })).body;
    expect(
      gateV2Content(gate({ approvalSubject: subject, references: [] })).body,
    ).toBe(before);
    expect(before).not.toContain("For reference");
  });

  test("lists them after a choice of variants too", () => {
    const body = bodyOf(
      gateV2Content(
        gate({
          approvalSubject: { variants: [{ id: "a", label: "Short", subject }] },
          references: [pr],
        }),
      ),
    );
    expect(body).toContain(
      `For reference — not part of what is approved:\n- [${pr.title}](${pr.url})\n\nTo choose,`,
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
