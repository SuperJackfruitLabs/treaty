import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { checkOpenApi } from "../packages/contracts/src/openapi-check.ts";
import {
  openApi,
  validateParameters,
  validateRequest,
  validateResponse,
} from "../packages/contracts/src/http.ts";
import { isCases } from "../packages/contracts/src/cases.ts";
import { loadBundle } from "../packages/contracts/src/node.ts";
import { readRegistry } from "../packages/contracts/src/registry.ts";

const root = join(import.meta.dir, "..");
const bundle = loadBundle(root);
const registry = readRegistry(bundle);
const documents = [...bundle.files.keys()]
  .filter((p) => /^schemas\/http\/.+\.openapi\.json$/.test(p))
  .toSorted();

describe("schemas/http", () => {
  test("the number of HTTP contracts is recorded here, so adding one is a visible diff", () => {
    expect(documents).toEqual([
      "schemas/http/accounts/matrix-link-status.v1.openapi.json",
      "schemas/http/accounts/plane.v1.openapi.json",
      "schemas/http/agentpod/capability-catalog.v1.openapi.json",
      "schemas/http/agentpod/evidence.v1.openapi.json",
      "schemas/http/agentpod/fleet.v1.openapi.json",
      "schemas/http/agentpod/live-activity.v1.openapi.json",
      "schemas/http/salaam/operator.v1.openapi.json",
      "schemas/http/superlibrary/api.v1.openapi.json",
      "schemas/http/superpipeline/agent-work.v1.openapi.json",
      "schemas/http/superpipeline/approvals.v1.openapi.json",
      "schemas/http/superpipeline/board-read.v1.openapi.json",
      "schemas/http/superpipeline/decisions.v1.openapi.json",
      "schemas/http/superpipeline/placement.v1.openapi.json",
      "schemas/http/superpipeline/push.v1.openapi.json",
      "schemas/http/superwitness/runs.v1.openapi.json",
    ]);
  });

  for (const path of documents) {
    test(`${path} keeps every rule`, () => {
      expect(checkOpenApi(bundle, path, registry)).toEqual([]);
    });
  }

  test("every http or ipc crossing's OpenAPI documents exist", () => {
    const missing = registry.crossings
      .filter((c) => c.kind === "http" || c.kind === "ipc")
      .flatMap((c) => c.contract)
      .filter((p) => p.endsWith(".openapi.json") && !documents.includes(p));
    expect(missing).toEqual([]);
  });

  describe("accounts plane: listAccessGrants", () => {
    const plane = "schemas/http/accounts/plane.v1.openapi.json";
    const api = openApi(bundle, plane);
    const op = api.operations.find((o) => o.id === "listAccessGrants");
    const raw: unknown = bundle.files.get(plane);
    const node = JSON.stringify(raw);

    test("is a GET read with the access:read scope and the four error codes", () => {
      expect(op?.method).toBe("get");
      expect(op?.path).toBe("/api/access/grants");
      expect(op?.errorCodes).toEqual([
        "invalid_credential",
        "suspended",
        "insufficient_scope",
        "invalid_request",
      ]);
      expect(node).toContain('"serviceCredential":["access:read"]');
    });

    test("its description carries the reader's rules verbatim", () => {
      for (const rule of [
        "Verbs nest: `propose` includes `comment`, which includes `read`; `publish` and `admin` include nothing.",
        "A resource ending in `/*` matches every resource whose name starts with that prefix, at any depth (`x/*` matches `x/a` and `x/a/b`, never `x` itself), except those the outside system marks closed to agents (on a forge, the repository topic `agents-closed`); an exact resource always matches.",
        "A reader treats a grant whose `expiresAt` has passed as absent.",
        "The answer has one entry for each distinct principal asked about, and no others; a principal asked about twice appears once.",
        "`status` other than `active` means no access.",
      ])
        expect(node).toContain(JSON.stringify(rule).slice(1, -1));
    });

    test("the query cases hold: 1 to 200 principal ids, repeated", () => {
      const cases = bundle.files.get(
        "fixtures/http/accounts/access-grants.v1.cases.json",
      );
      expect(isCases(cases)).toBe(true);
      if (!isCases(cases)) return;
      const check = (body: unknown) =>
        validateParameters(bundle, api, "listAccessGrants", {
          query: queryOf(body),
        });
      for (const [label, body] of Object.entries(cases.valid))
        expect([label, check(body).errors]).toEqual([label, []]);
      expect(cases.invalid.length).toBeGreaterThanOrEqual(3);
      for (const { why, body } of cases.invalid)
        expect([why, check(body).valid]).toEqual([why, false]);
    });

    test("the response cases name every refusal the contract promises", () => {
      const cases = bundle.files.get(
        "fixtures/http/accounts/plane.v1.cases.json",
      );
      const why = isRecord(cases) ? invalidReasons(cases) : [];
      for (const needle of [
        "suspended principal with grants",
        "suspended principal with accounts",
        "`*`",
        "Super*",
        "no verbs",
        "write",
        "duplicate verb",
        "team:x",
        "Forge",
        "individual grant with no expiry",
      ])
        expect(why.some((w) => w.includes(needle))).toBe(true);
    });
  });
});

describe("accounts plane: decideAccess", () => {
  const plane = "schemas/http/accounts/plane.v1.openapi.json";
  const file = "fixtures/http/accounts/access-decide.v1.cases.json";
  const api = openApi(bundle, plane);
  const op = api.operations.find((o) => o.id === "decideAccess");
  const node = JSON.stringify(bundle.files.get(plane));
  const cases = bundle.files.get(file);
  const part = (name: string): unknown => {
    if (!isRecord(cases)) return undefined;
    if (name === "request") return cases.request;
    return isRecord(cases.responses) ? cases.responses[name] : undefined;
  };

  test("is a POST with the policy:decide scope and the four error codes", () => {
    expect(op?.method).toBe("post");
    expect(op?.path).toBe("/api/access/decide");
    expect(op?.errorCodes).toEqual([
      "invalid_credential",
      "suspended",
      "insufficient_scope",
      "invalid_request",
    ]);
    const raw = bundle.files.get(plane);
    const post =
      isRecord(raw) && isRecord(raw.paths)
        ? raw.paths["/api/access/decide"]
        : undefined;
    const security =
      isRecord(post) && isRecord(post.post) ? post.post.security : undefined;
    expect(security).toEqual([{ serviceCredential: ["policy:decide"] }]);
  });

  test("its description carries the decision rules verbatim", () => {
    const rule =
      "Deny by default: a resource is allowed only when a grant permits the verb and no denial removes it. Verbs nest as in `listAccessGrants`. `closed` says whether the outside system marks the resource closed to agents; a caller that cannot see the outside system omits it, the answer then treats the resource as open, and enforcement on the wire still refuses a closed one. Reasons: the ids of the grants that allowed it, or of the denials that refused it, or `no-grant`, `no-policy`, `unknown-subject`, `suspended`, `policy-error`. With no policy every decision is a refusal and `decisionId` is null.";
    expect(node).toContain(JSON.stringify(rule).slice(1, -1));
  });

  test("the accounts.plane-api crossing names the cases file", () => {
    const crossing = registry.crossings.find(
      (c) => c.id === "accounts.plane-api",
    );
    expect(crossing?.contract).toContain(file);
  });

  test("the cases file is the document's own decideAccess cases, unchanged", () => {
    const own = bundle.files.get("fixtures/http/accounts/plane.v1.cases.json");
    const conventional =
      isRecord(own) && isRecord(own.operations)
        ? own.operations.decideAccess
        : undefined;
    expect(isRecord(cases)).toBe(true);
    expect(conventional).toEqual({
      request: part("request"),
      responses: { "200": part("200") },
    });
  });

  test("the request cases hold", () => {
    const request = part("request");
    expect(isCases(request)).toBe(true);
    if (!isCases(request)) return;
    for (const [label, body] of Object.entries(request.valid))
      expect([
        label,
        validateRequest(bundle, api, "decideAccess", body).errors,
      ]).toEqual([label, []]);
    for (const { why, body } of request.invalid)
      expect([
        why,
        validateRequest(bundle, api, "decideAccess", body).valid,
      ]).toEqual([why, false]);
  });

  test("the response cases hold", () => {
    const ok = part("200");
    expect(isCases(ok)).toBe(true);
    if (!isCases(ok)) return;
    for (const [label, body] of Object.entries(ok.valid))
      expect([
        label,
        validateResponse(bundle, api, "decideAccess", 200, body).errors,
      ]).toEqual([label, []]);
    for (const { why, body } of ok.invalid)
      expect([
        why,
        validateResponse(bundle, api, "decideAccess", 200, body).valid,
      ]).toEqual([why, false]);
  });

  test("the cases cover what the contract promises", () => {
    const request = part("request");
    const ok = part("200");
    if (!isCases(request) || !isCases(ok)) throw new Error("no cases");
    const valid = Object.values(request.valid);
    expect(
      valid.some((b) =>
        resourcesOf(b).some((r) => isRecord(r) && !("closed" in r)),
      ),
    ).toBe(true);
    expect(
      valid.some(
        (b) =>
          resourcesOf(b).some((r) => isRecord(r) && r.closed === true) &&
          resourcesOf(b).some((r) => isRecord(r) && r.closed === false),
      ),
    ).toBe(true);
    expect(
      Object.values(ok.valid).some(
        (b) =>
          isRecord(b) &&
          b.policyVersion === null &&
          Array.isArray(b.decisions) &&
          b.decisions.length > 0 &&
          b.decisions.every(
            (d: unknown) =>
              isRecord(d) &&
              d.allow === false &&
              JSON.stringify(d.reasons) === '["no-policy"]' &&
              d.decisionId === null,
          ),
      ),
    ).toBe(true);
    const whys = [...request.invalid, ...ok.invalid].map((c) => c.why);
    for (const needle of [
      "`resources: []`",
      "33 resources",
      "`acme/*`",
      "`write`",
      "`Forge`",
      "extra top-level field",
      "`pdc_x`",
    ])
      expect([needle, whys.some((w) => w.includes(needle))]).toEqual([
        needle,
        true,
      ]);
  });
});

describe("superpipeline claim reasons", () => {
  const sentence =
    "`access_denied`: the workspace does not let the claimant propose on a repository the card writes to. `access_unavailable`: the board could not get that answer.";
  for (const path of [
    "schemas/http/superpipeline/agent-work.v1.openapi.json",
    "schemas/http/superpipeline/placement.v1.openapi.json",
  ])
    test(`${path} knows access_denied and access_unavailable`, () => {
      const raw = bundle.files.get(path);
      const components = isRecord(raw) ? raw.components : undefined;
      const schemas = isRecord(components) ? components.schemas : undefined;
      const reason = isRecord(schemas) ? schemas.ClaimReason : undefined;
      if (!isRecord(reason)) throw new Error("no ClaimReason");
      expect(reason["x-treaty-known-values"]).toContain("access_denied");
      expect(reason["x-treaty-known-values"]).toContain("access_unavailable");
      expect(String(reason.description)).toContain(sentence);
    });
});

function isRecord(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function resourcesOf(body: unknown): unknown[] {
  return isRecord(body) && Array.isArray(body.resources) ? body.resources : [];
}

function queryOf(body: unknown): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  if (isRecord(body))
    for (const [k, v] of Object.entries(body))
      if (Array.isArray(v)) out[k] = v.filter((x) => typeof x === "string");
  return out;
}

function invalidReasons(cases: Record<string, unknown>): string[] {
  const grants = isRecord(cases.operations)
    ? cases.operations.listAccessGrants
    : undefined;
  const ok =
    isRecord(grants) && isRecord(grants.responses)
      ? grants.responses["200"]
      : undefined;
  return isRecord(ok) && Array.isArray(ok.invalid)
    ? ok.invalid.flatMap((c: unknown) =>
        isRecord(c) && typeof c.why === "string" ? [c.why] : [],
      )
    : [];
}
