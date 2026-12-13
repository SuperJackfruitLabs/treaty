---
title: treaty-matrix-events
description: "@superjackfruitlabs/treaty-matrix-events: the board-room Matrix event contract as JSON Schemas, a valid and refused corpus, and the builders and parsers."
---

[`@superjackfruitlabs/treaty-matrix-events`](https://www.npmjs.com/package/@superjackfruitlabs/treaty-matrix-events)
is the board-room Matrix event contract: every event a board's work crosses chat on, as data and as
TypeScript, so the carriers (AgentPod's hub and SuperExchange) and SuperMessage check the same
rules. Use it when you post board cards into Matrix, read the answers people send back, or render
them.

- **`schemas/*.json`:** one JSON Schema per type, named by its type string. The contract for
  readers in any language. The [Matrix catalogue](/matrix/) has a page for each.
- **`examples.json`:** the corpus the schemas are checked against, with what refuses each invalid
  case. See [Fixtures](/fixtures/#the-matrix-corpus-says-what-refuses-each-case).
- **TypeScript:** builders that take the bodies SuperPipeline sends and return Matrix content, and
  parsers that take a person's answer and return what a carrier acts on.

```ts
import { gateV2Content, parseGateDecision } from "@superjackfruitlabs/treaty-matrix-events";
import gateV2 from "@superjackfruitlabs/treaty-matrix-events/schemas/dev.superpipeline.gate.v2.json" with { type: "json" };
```

Those imports let you build the card and validate it against the same schema that readers in other
languages use.

Nothing in the package touches your database, homeserver or log. Judging an answer against what was
posted, and acting on it, stay with the carrier.

## Some of what it exports

| Export | What |
| --- | --- |
| `gateV2Content()`, `questionV2Content()`, `deliveryV2Content()`, `attentionV2Content()` | Build a card's Matrix content from what SuperPipeline sent. |
| `parseGateDecision()`, `parseQuestionAnswer()`, `parseDeliveryAnswer()`, `parseAttentionAnswer()` | Read a person's answer into what a carrier acts on, or `null`. |
| `isGatePending()`, `isElicitationPending()`, `isDeliveryPending()`, `isAttentionPending()` | Check a SuperPipeline body before building from it. |
| `isSubjectExpiry()` | Check the strict RFC 3339 rule for a subject's `expires_at`, which the schemas express with `format` and `pattern`. |
| `uniqueByViolations()` | Check the `x-uniqueBy` rules JSON Schema cannot state. |
| `gateReferencesV2()`, `deepLinkField()`, `isSafeHttpsLink()` | Bound a gate's references (safe links only, never cut, ten at most within 1,500 bytes, the rest counted) and a card's `deep_link`; the link rule itself. |
| `boardRoomNames()` | The board room's alias and speaker for a carrier: `agentpod` or `superexchange`. |

## The rules it keeps

- **Type strings never change.** We publish a breaking change as a new type (`.v2` to `.v3`) beside the old
  one; an additive change bumps `schema_version` inside the content unless ignoring it can never
  let a reader approve or act wrongly, because the producer still judges every answer (gate.v2's
  `checks`, `run_id` and `references`, a card's `deep_link`). See [Versioning](/versioning/).
- **A gate's `references` are for reference only.** An approval approves the gate's stage, or its
  subject's digest, never what a link points at; a client draws them apart from the subject, and
  they never decide whether an approving option is offered.
- **A link opens the host it shows, and is never cut.** `references[].url` and every `deep_link`
  pass `isSafeHttpsLink`: `https://`, at most 2048 characters of printable ASCII with no `<`, `>` or
  backslash, an authority with no `@`, a host written plainly (letters, digits, dots and hyphens
  whose last label starts with a letter, or a bracketed IPv6 literal) that is exactly the hostname a
  URL parser gives. One that is not is left out, never shortened. A client shows the host beside
  the label. A reference's label has no control or format characters.
- **A subject's `expires_at`** (on gate.v2, question.v2, delivery.v2 and permission.v2) is an RFC
  3339 date-time with seconds and an explicit offset, or null. The schemas carry both `"format":
  "date-time"` and a `pattern`, because a validator need not assert `format`.
- **`x-uniqueBy`** lists the paths whose values must not repeat: `options[].id` is the `id` of every
  option.
