/**
 * Does a gate.v2 still reach the room? Matrix refuses an event over 65,536 bytes, and in an
 * encrypted board room Megolm's base64 makes the content a third larger first. SuperMessage draws a
 * gate.v2 only when its payload, measured without `body`, the embedded v1 card and (on a
 * subject-bound gate) `handoff_summary`, is at most 32 KiB (`GATE_V2_PAYLOAD_MAX_BYTES` and
 * `embedded_payload` in `crates/supermessage-core/src/gate_v2.rs`); a larger one falls back to the
 * v1 card.
 *
 * The event measured is what a carrier sends: gate.v2's content with the v1 card under
 * `dev.superpipeline.gate`, as the AgentPod hub's `sendGateEvents` does.
 *
 * Two cases. **A full gate the board can send today:** every field this package bounds at its
 * bound (the preview's 16,000 bytes, the summary's 4,000, references at their budget), and for what
 * nothing bounds (a card title, the board's option labels) the most the board sends in practice.
 * That must fit. **Every field at its schema maximum** (20 options of 200-character ids and
 * labels, 32 quorum approvals, five 2048-character check URLs) does not fit even with no
 * references at all; that is older than references and not theirs to fix, so the second test holds
 * only what references add to it.
 */

import { describe, expect, test } from "bun:test";
import {
  GATE_REFERENCES_BYTES,
  GATE_REQUEST_CONTENT_KEY,
  gateRequestCard,
  gateV2Content,
  type GatePendingDelivery,
} from "../src/index.ts";

const MATRIX_EVENT_MAX = 65_536;
/** SuperMessage's `GATE_V2_PAYLOAD_MAX_BYTES`. */
const SUPERMESSAGE_PAYLOAD_MAX = 32 * 1024;
/**
 * What an event carries besides its content: event id, sender, room id, timestamps, hashes,
 * signatures, prev and auth events, and for an encrypted one the Megolm session, device and sender
 * key. Generous on purpose.
 */
const ENVELOPE = 1_500;

const utf8 = new TextEncoder();
const bytes = (v: unknown): number => utf8.encode(JSON.stringify(v)).length;

const ROOM = "!abcdefghijklmnopqrstuvwx:superjackfruit.com";
const LINK = "https://superpipeline.dev/b/brd_7c1f2a40/c/crd_6b40aa31";

/** The event a carrier sends, and the sizes that decide whether it lands and is drawn. */
function measure(d: GatePendingDelivery) {
  const content: Record<string, unknown> = {
    ...gateV2Content(d, LINK),
    [GATE_REQUEST_CONTENT_KEY]: gateRequestCard(d, LINK),
  };
  const plain = bytes({ type: "m.room.message", content, room_id: ROOM });
  // Megolm: AES-CBC (padding to 16), a header, an 8-byte MAC and a 64-byte signature, then
  // unpadded base64.
  const sealed = Math.ceil(((Math.ceil((plain + 1) / 16) * 16 + 80) * 4) / 3);
  const {
    body: _body,
    [GATE_REQUEST_CONTENT_KEY]: _card,
    handoff_summary: _summary,
    ...payload
  } = content;
  return {
    unencrypted: plain + ENVELOPE,
    encrypted: sealed + ENVELOPE,
    payload: bytes(payload),
  };
}

/** A preview filling its whole 16,000-byte budget: four blocks of 4,000 JSON bytes. */
const fullPreview = Array.from({ length: 4 }, () => ({
  type: "text",
  label: "L".repeat(198),
  text: "x".repeat(3_798),
}));

/** A subject whose preview fills its budget. */
const fullSubject = {
  id: "sub_0123456789abcdef0123",
  digest: `sha256:${"d".repeat(64)}`,
  schema: "social-publish/v1",
  revision: 3,
  expiresAt: "2030-01-02T03:04:05Z",
  preview: fullPreview,
  previewComplete: true,
};

/** One variant of a choice, its subject as full as `fullSubject`. */
const variant = (id: string) => ({
  id,
  label: `Version ${id}`,
  subject: { ...fullSubject, id: `sub_${id}` },
});

const publishing = [
  {
    id: "approve_manual",
    label: "Approve — I'll post it myself",
    meaning: "approve",
    needsComment: false,
    delivery: "manual",
  },
  {
    id: "approve_automatic",
    label: "Approve — post automatically",
    meaning: "approve",
    needsComment: false,
    delivery: "automatic",
  },
  {
    id: "request_changes",
    label: "Request changes",
    meaning: "revise",
    needsComment: true,
  },
  { id: "reject", label: "Reject", meaning: "reject", needsComment: false },
];

/** References that fill the budget: many short ones, then one too large to fit. */
const references = [
  ...Array.from({ length: 12 }, (_, n) => ({
    title: `Release evidence, part ${n} of the 0.4 notes`,
    url: `https://app.superlibrary.dev/a/itm_0123456789abc${n.toString(16).padStart(3, "0")}/v/12`,
    provider: "superlibrary",
    sourceType: "artifact",
    externalId: `itm_0123456789abc${n.toString(16).padStart(3, "0")}`,
    version: "12",
  })),
  { title: "Long", url: `https://a.example/${"u".repeat(2_000)}` },
];

/** A subject-bound gate with everything a board sends today at its fullest. */
const full = (
  over: Partial<GatePendingDelivery> = {},
): GatePendingDelivery => ({
  event: "gate.pending",
  boardId: "brd_7c1f2a40",
  cardId: "crd_6b40aa31",
  gateId: "gate_8f3a11c2",
  stageKey: "review",
  returnStageKey: "draft",
  cardTitle: "T".repeat(200),
  producedBy: "agt_31d0aa52",
  handoffSummary: "h".repeat(5_000),
  options: publishing,
  approvalSubject: fullSubject,
  runId: "run_0123456789abcdef0123",
  quorum: {
    required: 5,
    from: "deciders",
    approvals: Array.from({ length: 4 }, (_, n) => ({
      principalId: `prn_${n}`.padEnd(128, "p"),
      at: "2030-01-02T03:04:05.123Z",
    })),
  },
  release: { holdForMinutes: 10_080, notBefore: "2030-01-02T03:04:05Z" },
  checks: Array.from({ length: 5 }, (_, n) => ({
    name: `${n}`.padEnd(40, "c"),
    provider: "ci",
    status: "passed",
    url: `https://forge.superjackfruit.com/acme/app/actions/runs/${n}${"0".repeat(150)}`,
  })),
  deadline: {
    remindAt: "2030-01-02T03:04:05Z",
    escalateAt: "2030-01-02T03:04:05Z",
  },
  references,
  ts: "2030-01-01T00:00:00Z",
  ...over,
});

describe("a gate.v2 at its fullest", () => {
  test("a subject-bound gate still reaches an encrypted room, and SuperMessage still draws it", () => {
    const d = full();
    expect(gateV2Content(d).subject).toMatchObject({ preview_complete: true });
    const size = measure(d);
    expect(size.unencrypted).toBeLessThanOrEqual(MATRIX_EVENT_MAX);
    expect(size.encrypted).toBeLessThanOrEqual(MATRIX_EVENT_MAX);
    expect(size.payload).toBeLessThanOrEqual(SUPERMESSAGE_PAYLOAD_MAX);
  });

  test("so does a choice of three variants", () => {
    const d = full({
      approvalSubject: { variants: ["a", "b", "c"].map(variant) },
    });
    const size = measure(d);
    expect(size.unencrypted).toBeLessThanOrEqual(MATRIX_EVENT_MAX);
    expect(size.encrypted).toBeLessThanOrEqual(MATRIX_EVENT_MAX);
    expect(size.payload).toBeLessThanOrEqual(SUPERMESSAGE_PAYLOAD_MAX);
  });

  test("references add at most their budget and one sentence, whatever else the gate holds", () => {
    // Every other field at its schema maximum, which is too large with or without references.
    const huge = full({
      options: Array.from({ length: 20 }, (_, n) => ({
        id: `${n}`.padEnd(200, "o"),
        label: "é".repeat(200),
        meaning: "approve",
        needsComment: false,
      })),
      cardTitle: "é".repeat(200),
    });
    const many = Array.from({ length: 40 }, (_, n) => ({
      title: "é".repeat(400),
      url: `https://a.example/${n}/${"u".repeat(300)}`,
      provider: "superlibrary",
      sourceType: "artifact",
      externalId: "e".repeat(200),
      version: "v".repeat(200),
    }));
    for (const d of [full(), huge]) {
      const { references: _none, ...bare } = d;
      const without = measure(bare);
      const withRefs = measure({ ...d, references: many });
      // The field once, each reference's object within the budget, plus the list's brackets and
      // key, `references_omitted`, and the prose's one sentence.
      expect(withRefs.unencrypted - without.unencrypted).toBeLessThanOrEqual(
        GATE_REFERENCES_BYTES + 200,
      );
    }
  });
});
