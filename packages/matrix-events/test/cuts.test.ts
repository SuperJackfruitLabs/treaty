/**
 * A display cut never splits a surrogate pair. Each builder below cuts text to a bound counted in
 * UTF-16 code units; one whose cut lands between the halves of an emoji left a lone high surrogate,
 * which a strict JSON encoder or a Rust `String` refuses and a renderer draws as a replacement
 * character. Each test puts an emoji exactly across its builder's bound.
 */

import { describe, expect, test } from "bun:test";
import {
  checksWaitingContent,
  cutText,
  decisionNoticeContent,
  gateOptionsV2,
  permissionOptionsV2,
  pulledBackContent,
  releasedContent,
  type GatePendingDelivery,
} from "../src/index.ts";

/** `max - 2` ASCII characters, then an emoji whose second half would be the cut's last unit. */
const across = (max: number) => `${"a".repeat(max - 2)}😀 and more`;
const wellFormed = (v: unknown) =>
  typeof v === "string" && v.isWellFormed() && v.endsWith("…");

describe("a display cut", () => {
  test("steps back rather than split a surrogate pair", () => {
    expect(cutText(across(10), 10)).toBe(`${"a".repeat(8)}…`);
    expect(cutText("short", 10)).toBe("short");
    expect(cutText("a😀", 3)).toBe("a😀");
    expect(cutText(`${"a".repeat(9)}😀`, 10)).toBe(`${"a".repeat(9)}…`);
  });

  test("of a gate option's label", () => {
    const d: GatePendingDelivery = {
      event: "gate.pending",
      boardId: "brd_1",
      cardId: "crd_1",
      gateId: "gate_1",
      stageKey: "review",
      returnStageKey: "draft",
      cardTitle: "Ship it",
      producedBy: "agt_1",
      options: [{ id: "approve", label: across(200) }],
      ts: "2030-01-01T00:00:00Z",
    };
    expect(wellFormed(gateOptionsV2(d)[0]?.label)).toBe(true);
  });

  test("of a permission option's label", () => {
    const [o] = permissionOptionsV2([
      { optionId: "allow", name: across(200), kind: "allow_once" },
    ]);
    expect(wellFormed(o?.label)).toBe(true);
  });

  test("of a card title on a checks.waiting card", () => {
    const content = checksWaitingContent({
      boardId: "brd_1",
      cardId: "crd_1",
      cardTitle: across(120),
      stageKey: "review",
      stageName: "Review",
      checks: [{ name: "build", provider: "ci", status: "pending" }],
    });
    expect(wellFormed(content.card_title)).toBe(true);
  });

  test("of a card title in a reminder", () => {
    const content = decisionNoticeContent(
      {
        event: "decision.reminded",
        boardId: "brd_1",
        cardId: "crd_1",
        cardTitle: across(120),
        stageKey: "review",
        decisionKind: "gate",
        decisionId: "gate_1",
        waitingSince: "2030-01-01T09:00:00.000Z",
        remindedAt: "2030-01-01T12:00:00.000Z",
        ts: "2030-01-01T12:00:00.000Z",
      },
      "$card",
    );
    const body = String(content.body);
    expect(body.isWellFormed()).toBe(true);
    expect(body).toContain(`${"a".repeat(118)}…`);
  });

  test("of a blocked release's reason and a pull-back's comment", () => {
    const held = { boardId: "brd_1", cardId: "crd_1", gateId: "gate_1" };
    const released = releasedContent(
      {
        ...held,
        event: "decision.released",
        decision: "approve",
        releaseAt: "2030-01-01T00:00:00Z",
        releasedAt: "2030-01-01T00:00:00Z",
        outcome: "blocked",
        reason: across(300),
      },
      "$gate",
    );
    expect(JSON.stringify(released).includes("\\ud83d")).toBe(false);
    expect(String(released.body).isWellFormed()).toBe(true);
    const pulled = pulledBackContent(
      {
        ...held,
        event: "decision.pulled_back",
        pulledBackBy: "prn_00e5464a206549ff8c78",
        at: "2030-01-01T00:00:00Z",
        comment: across(500),
      },
      "rakesh",
      "$gate",
    );
    expect(String(pulled.body).isWellFormed()).toBe(true);
  });
});
