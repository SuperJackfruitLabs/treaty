import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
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
  const api = openApi(bundle, plane);
  const op = api.operations.find((o) => o.id === "decideAccess");
  const node = JSON.stringify(bundle.files.get(plane));
  const own = bundle.files.get("fixtures/http/accounts/plane.v1.cases.json");
  const cases =
    isRecord(own) && isRecord(own.operations)
      ? own.operations.decideAccess
      : undefined;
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

  test("the accounts.plane-api crossing names the document", () => {
    const crossing = registry.crossings.find(
      (c) => c.id === "accounts.plane-api",
    );
    expect(crossing?.contract).toContain(plane);
  });

  test("a reader holds the answer to the question, index by index", () => {
    expect(node).toContain(
      "A reader that finds a different length, or a system or path that differs at any index, treats the answer as unavailable.",
    );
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
      "`decisions: []`",
      "`reasons: []`",
    ])
      expect([needle, whys.some((w) => w.includes(needle))]).toEqual([
        needle,
        true,
      ]);
  });
});

describe("accounts plane: access requests", () => {
  const plane = "schemas/http/accounts/plane.v1.openapi.json";
  const api = openApi(bundle, plane);
  const raw = bundle.files.get(plane);
  const node = JSON.stringify(raw);
  const own = bundle.files.get("fixtures/http/accounts/plane.v1.cases.json");
  const side = bundle.files.get(
    "fixtures/http/accounts/access-requests.v1.cases.json",
  );
  const opCases = (id: string): Record<string, unknown> => {
    const ops = isRecord(own) && isRecord(own.operations) ? own.operations : {};
    const op = ops[id];
    return isRecord(op) ? op : {};
  };
  const responseCases = (id: string, status: string): unknown => {
    const responses = opCases(id).responses;
    return isRecord(responses) ? responses[status] : undefined;
  };
  const operationAt = (path: string, method: string) => {
    const paths = isRecord(raw) && isRecord(raw.paths) ? raw.paths : {};
    const item = paths[path];
    const op = isRecord(item) ? item[method] : undefined;
    return isRecord(op) ? op : {};
  };

  test("createAccessRequest is a POST with the access:request scope and its codes", () => {
    const op = api.operations.find((o) => o.id === "createAccessRequest");
    expect(op?.method).toBe("post");
    expect(op?.path).toBe("/api/access/requests");
    expect(op?.errorCodes).toEqual([
      "invalid_credential",
      "suspended",
      "insufficient_scope",
      "invalid_request",
      "unknown_principal",
      "verb_not_grantable",
      "duration_too_long",
      "request_key_conflict",
      "already_granted",
      "too_many_pending",
    ]);
    const post = operationAt("/api/access/requests", "post");
    expect(post.security).toEqual([{ serviceCredential: ["access:request"] }]);
    expect(Object.keys(isRecord(post.responses) ? post.responses : {})).toEqual(
      ["200", "201", "400", "401", "403", "409", "422", "423", "429"],
    );
  });

  test("getAccessRequest is a GET with the same scope, not_found for another agent", () => {
    const op = api.operations.find((o) => o.id === "getAccessRequest");
    expect(op?.method).toBe("get");
    expect(op?.path).toBe("/api/access/requests/{requestId}");
    expect(op?.errorCodes).toEqual([
      "invalid_credential",
      "suspended",
      "insufficient_scope",
      "invalid_request",
      "not_found",
    ]);
    const get = operationAt("/api/access/requests/{requestId}", "get");
    expect(get.security).toEqual([{ serviceCredential: ["access:request"] }]);
  });

  test("a request key stands for the fields accounts compares", () => {
    expect(node).toContain(
      "The ask a key stands for is the request's system, resource (in any case), verbs, reason, card and durationHours: the same key with the same ask answers the request it made (200); the same key with any of those changed answers 409 `request_key_conflict`. A client derives its key from those same fields, so a changed ask gets a new key.",
    );
    const conflict = responseCases("createAccessRequest", "409");
    expect(
      isCases(conflict) &&
        Object.keys(conflict.valid).some((l) => l.includes("changed reason")),
    ).toBe(true);
  });

  test("every refusal status has a case for its codes", () => {
    for (const [id, statuses] of [
      ["createAccessRequest", ["400", "409", "422", "429"]],
      ["getAccessRequest", ["400", "404"]],
    ] as const)
      for (const status of statuses)
        holdCases(`${id} ${status}`, responseCases(id, status), (b) =>
          validateResponse(bundle, api, id, Number(status), b),
        );
  });

  test("the digest and the grant's expiry are stated verbatim", () => {
    const rule =
      "The digest is `sha256:` and the hex SHA-256 of the RFC 8785 canonical JSON of `{schema, id, principal, system, resource (lowercased), verbs (sorted), durationHours, reason, card}`. A grant written from an approval expires `durationHours` after `decidedAt`.";
    expect(node).toContain(JSON.stringify(rule).slice(1, -1));
  });

  test("the request, response and conflict cases hold", () => {
    holdCases("request", opCases("createAccessRequest").request, (b) =>
      validateRequest(bundle, api, "createAccessRequest", b),
    );
    for (const status of [200, 201, 409])
      holdCases(
        `create ${status}`,
        responseCases("createAccessRequest", String(status)),
        (b) => validateResponse(bundle, api, "createAccessRequest", status, b),
      );
    holdCases("get 200", responseCases("getAccessRequest", "200"), (b) =>
      validateResponse(bundle, api, "getAccessRequest", 200, b),
    );
  });

  test("the cases cover what the contract promises", () => {
    const request = opCases("createAccessRequest").request;
    const read = responseCases("getAccessRequest", "200");
    const replay = responseCases("createAccessRequest", "200");
    const conflict = responseCases("createAccessRequest", "409");
    if (!isCases(request) || !isCases(read) || !isCases(replay))
      throw new Error("no cases");
    if (!isCases(conflict)) throw new Error("no conflict cases");
    const statuses = Object.values(read.valid).map((b) =>
      isRecord(b) ? b.status : undefined,
    );
    for (const s of ["pending", "approved", "denied", "expired", "refused"])
      expect([s, statuses.includes(s)]).toEqual([s, true]);
    expect(
      Object.values(read.valid).some(
        (b) => isRecord(b) && b.status === "approved" && isRecord(b.grant),
      ),
    ).toBe(true);
    expect(
      Object.values(read.valid).some(
        (b) =>
          isRecord(b) &&
          b.status === "refused" &&
          typeof b.refusal === "string",
      ),
    ).toBe(true);
    expect(Object.keys(replay.valid).some((l) => l.includes("replayed"))).toBe(
      true,
    );
    expect(
      Object.values(conflict.valid).some(
        (b) => isRecord(b) && b.error === "already_granted",
      ),
    ).toBe(true);
    const whys = [...request.invalid, ...read.invalid, ...conflict.invalid].map(
      (c) => c.why,
    );
    for (const needle of [
      "`acme/*`",
      "`verbs: []`",
      "`durationHours: 0`",
      "`durationHours: 721`",
      "`requestKey` with a space",
      "`approved` without `grant`",
      "`pending` with `decidedBy`",
      "`acr_123`",
      "`already_granted` without the grant",
    ])
      expect([needle, whys.some((w) => w.includes(needle))]).toEqual([
        needle,
        true,
      ]);
  });

  test("the query cases hold: one principal id", () => {
    const query = isRecord(side) ? side.query : undefined;
    expect(isCases(query)).toBe(true);
    if (!isCases(query)) return;
    holdCases("query", query, (body) =>
      validateParameters(bundle, api, "getAccessRequest", {
        query: queryOf(body),
        path: { requestId: "acr_0123456789abcdef" },
      }),
    );
  });

  test("every digest vector is the RFC 8785 digest of its request", () => {
    const vectors =
      isRecord(side) && Array.isArray(side.digest) ? side.digest : [];
    expect(vectors.length).toBeGreaterThan(0);
    for (const v of vectors) {
      if (!isRecord(v) || !isRecord(v.request)) throw new Error("bad vector");
      const r = v.request;
      const verbs = Array.isArray(r.verbs) ? r.verbs.map(String) : [];
      const subject = {
        schema: "access-request/v1",
        id: r.id,
        principal: r.principal,
        system: r.system,
        resource: String(r.resource).toLowerCase(),
        verbs: verbs.toSorted(),
        durationHours: r.durationHours,
        reason: r.reason,
        card: r.card,
      };
      const canonical = canonicalJson(subject);
      expect(canonical).toBe(String(v.canonical));
      expect(
        `sha256:${createHash("sha256").update(canonical).digest("hex")}`,
      ).toBe(String(v.digest));
    }
  });

  test("the accounts.plane-api crossing names the query and digest cases", () => {
    const crossing = registry.crossings.find(
      (c) => c.id === "accounts.plane-api",
    );
    expect(crossing?.contract).toContain(
      "fixtures/http/accounts/access-requests.v1.cases.json",
    );
  });
});

describe("superpipeline approvals: the access-request subject", () => {
  const path = "schemas/http/superpipeline/approvals.v1.openapi.json";
  const api = openApi(bundle, path);
  const raw = bundle.files.get(path);
  const cases = bundle.files.get(
    "fixtures/http/superpipeline/approvals.v1.cases.json",
  );
  const ops =
    isRecord(cases) && isRecord(cases.operations) ? cases.operations : {};
  const create = ops.createApprovalRequest;
  const request = isRecord(create) ? create.request : undefined;

  test("an access-request/v1 subject is taken, a later schema is not", () => {
    if (!isCases(request)) throw new Error("no cases");
    const valid = Object.values(request.valid).filter(
      (b) => schemaOf(b) === "access-request/v1",
    );
    expect(valid.length).toBeGreaterThan(0);
    for (const b of valid)
      expect(
        validateRequest(bundle, api, "createApprovalRequest", b).errors,
      ).toEqual([]);
    const later = request.invalid.filter(
      (c) => schemaOf(c.body) === "access-request/v2",
    );
    expect(later.length).toBe(1);
    for (const c of later)
      expect(
        validateRequest(bundle, api, "createApprovalRequest", c.body).valid,
      ).toBe(false);
  });

  test("CreateApprovalRequest.subject is one of the two subjects", () => {
    const schemas =
      isRecord(raw) &&
      isRecord(raw.components) &&
      isRecord(raw.components.schemas)
        ? raw.components.schemas
        : {};
    const body = schemas.CreateApprovalRequest;
    const subject =
      isRecord(body) && isRecord(body.properties)
        ? body.properties.subject
        : undefined;
    expect(subject).toEqual({
      oneOf: [
        { $ref: "#/components/schemas/StkCapabilitySubject" },
        { $ref: "#/components/schemas/AccessRequestSubject" },
      ],
    });
    const access = schemas.AccessRequestSubject;
    const props =
      isRecord(access) && isRecord(access.properties) ? access.properties : {};
    expect(props.schema).toEqual({ const: "access-request/v1" });
    expect(props.revision).toEqual({ const: 1 });
  });

  test("an access-request subject is posted only with access-requests:write", () => {
    const paths = isRecord(raw) && isRecord(raw.paths) ? raw.paths : {};
    const item = paths["/v1/boards/{boardId}/approval-requests"];
    const post = isRecord(item) && isRecord(item.post) ? item.post : {};
    expect(post.security).toEqual([
      { serviceToken: ["approval-requests:write"] },
      { serviceToken: ["access-requests:write"] },
    ]);
    expect(String(post.description)).toContain(
      "An access-request/v1 subject needs access-requests:write and an stk-capability/v1 subject approval-requests:write; a token holding only the other is refused with FORBIDDEN.",
    );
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

/** RFC 8785 canonical JSON of strings, integers, arrays and plain objects (all a subject holds). */
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (isRecord(value))
    return `{${Object.keys(value)
      .toSorted()
      .map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`)
      .join(",")}}`;
  return JSON.stringify(value);
}

/** Every valid case passes `validate` and every invalid one fails it. */
function holdCases(
  label: string,
  cases: unknown,
  validate: (body: unknown) => { valid: boolean; errors: string[] },
): void {
  expect([label, isCases(cases)]).toEqual([label, true]);
  if (!isCases(cases)) return;
  for (const [l, body] of Object.entries(cases.valid))
    expect([l, validate(body).errors]).toEqual([l, []]);
  for (const { why, body } of cases.invalid)
    expect([why, validate(body).valid]).toEqual([why, false]);
}

function schemaOf(body: unknown): unknown {
  return isRecord(body) && isRecord(body.subject)
    ? body.subject.schema
    : undefined;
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
