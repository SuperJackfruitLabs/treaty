import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { checkOpenApi } from "../src/openapi-check.ts";
import type { Registry } from "../src/registry.ts";
import { createBundle } from "../src/schemas.ts";

const root = join(import.meta.dir, "../../..");
const json = (path: string): unknown => JSON.parse(readFileSync(path, "utf8"));
const DOC = "schemas/http/superpipeline/sample.v1.openapi.json";
const CASES = "fixtures/http/superpipeline/sample.v1.cases.json";
const sampleDoc = json(join(import.meta.dir, "fixtures/sample.openapi.json"));
const sampleCases = json(join(import.meta.dir, "fixtures/sample.cases.json"));

const registry: Registry = {
  registry: "treaty crossings",
  version: 1,
  crossings: [
    {
      id: "superpipeline.sample",
      title: "Sample",
      owner: "superpipeline",
      consumers: ["agentpod"],
      kind: "http",
      status: "contracted",
      contract: [DOC],
      evidence: ["superpipeline:apps/api/src/index.ts"],
    },
  ],
};

type Edit = {
  in: "doc" | "cases";
  path: string[];
  /** The new value; `undefined` deletes, `{ push }` appends to an array. */
  to?: unknown;
  push?: unknown;
};

function apply(target: unknown, edit: Edit): void {
  const keys = [...edit.path];
  const last = keys.pop() ?? "";
  let node = target;
  for (const key of keys) node = Reflect.get(Object(node), key);
  if ("push" in edit) {
    const list: unknown = Reflect.get(Object(node), last);
    if (Array.isArray(list)) list.push(edit.push);
  } else if (edit.to === undefined) Reflect.deleteProperty(Object(node), last);
  else Reflect.set(Object(node), last, edit.to);
}

/** The sample bundle, with an edit applied to a fresh copy of the document or its cases. */
function bundleWith(edit?: Edit) {
  const doc = structuredClone(sampleDoc);
  const cases = structuredClone(sampleCases);
  if (edit) apply(edit.in === "doc" ? doc : cases, edit);
  return createBundle({
    "schemas/common/error.v1.json": json(
      join(root, "schemas/common/error.v1.json"),
    ),
    "contracts/error-codes.json": json(
      join(root, "contracts/error-codes.json"),
    ),
    [DOC]: doc,
    [CASES]: cases,
  });
}
const card = "/v1/boards/{boardId}/cards/{cardId}";
const ok200 = [
  "paths",
  card,
  "get",
  "responses",
  "200",
  "content",
  "application/json",
  "schema",
];
const err403 = [
  "paths",
  card,
  "get",
  "responses",
  "403",
  "content",
  "application/json",
  "schema",
];

/** A Matrix-envelope API with one operation, declaring `envelope`. */
const matrixDoc = (envelope: string) => ({
  openapi: "3.1.0",
  "x-treaty-error-envelope": envelope,
  paths: {
    "/_supermessage/v1/live-activity/tokens": {
      delete: {
        operationId: "removeLiveActivityToken",
        "x-treaty-error-codes": ["M_MISSING_TOKEN", "M_UNKNOWN_TOKEN"],
        responses: {
          "204": { description: "removed" },
          "401": {
            description: "refused",
            content: {
              "application/json": {
                schema: { $ref: "../../common/matrix-error.v1.json" },
              },
            },
          },
        },
      },
    },
  },
});

/** One GET in `envelope`, naming `errorCodes`. */
const docFor = (envelope: string, errorCodes: string[]) => ({
  openapi: "3.1.0",
  "x-treaty-error-envelope": envelope,
  paths: {
    "/api/sample": {
      get: {
        operationId: "readSample",
        "x-treaty-error-codes": errorCodes,
        responses: {
          "401": {
            description: "refused",
            content: {
              "application/json": {
                schema: { $ref: `../../common/${envelope}.json` },
              },
            },
          },
        },
      },
    },
  },
});

describe("checkOpenApi", () => {
  test("the sample keeps every rule", () => {
    expect(checkOpenApi(bundleWith(), DOC, registry)).toEqual([]);
  });

  const broken: [string, Edit, string][] = [
    [
      "an OpenAPI version other than 3.1",
      { in: "doc", path: ["openapi"], to: "3.0.3" },
      "not 3.1.x",
    ],
    [
      "a $ref that resolves nowhere",
      { in: "doc", path: ok200, to: { $ref: "#/components/schemas/Nope" } },
      "does not resolve",
    ],
    [
      "an operationId used twice",
      {
        in: "doc",
        path: ["paths", card, "delete", "operationId"],
        to: "getCard",
      },
      "used twice",
    ],
    [
      "an error code nobody registered",
      {
        in: "doc",
        path: ["paths", card, "get", "x-treaty-error-codes"],
        to: ["NO_SUCH_CODE"],
      },
      "NO_SUCH_CODE",
    ],
    [
      "an error response that is not the shared envelope",
      { in: "doc", path: err403, to: { type: "object" } },
      "must be schemas/common/error.v1.json",
    ],
    [
      "a response with no cases",
      { in: "cases", path: ["operations", "getCard"] },
      "getCard 200 has no valid cases",
    ],
    [
      "a request with no invalid cases",
      {
        in: "cases",
        path: ["operations", "createCard", "request", "invalid"],
        to: [],
      },
      "createCard request has no invalid cases",
    ],
    [
      "a valid case the schema refuses",
      {
        in: "cases",
        path: ["operations", "getCard", "responses", "200", "valid", "wrong"],
        to: { id: 1 },
      },
      'valid case "wrong" fails',
    ],
    [
      "an invalid case the schema accepts",
      {
        in: "cases",
        path: ["operations", "createCard", "request", "invalid"],
        push: { why: "fine really", body: { title: "x" } },
      },
      'invalid case "fine really" passes',
    ],
    [
      "an error case the envelope refuses",
      {
        in: "cases",
        path: ["operations", "getCard", "responses", "403"],
        to: {
          valid: { "a bare string": { error: "NOT_RUN_OWNER" } },
          invalid: [],
        },
      },
      'getCard 403: valid case "a bare string" fails',
    ],
    [
      "an invalid error case the envelope accepts",
      {
        in: "cases",
        path: ["operations", "getCard", "responses", "403"],
        to: {
          valid: {
            refused: { error: { code: "NOT_RUN_OWNER", message: "No." } },
          },
          invalid: [
            {
              why: "fine really",
              body: { error: { code: "NOT_RUN_OWNER", message: "No." } },
            },
          ],
        },
      },
      'getCard 403: invalid case "fine really" passes',
    ],
  ];
  for (const [what, edit, expected] of broken) {
    test(`refuses ${what}`, () => {
      const problems = checkOpenApi(bundleWith(edit), DOC, registry);
      expect(problems.join("\n")).toContain(expected);
    });
  }

  test("a flat-error.v1 API passes with flat error responses and its owner's flat codes", () => {
    const accountsDoc = "schemas/http/accounts/sample.v1.openapi.json";
    const doc = {
      openapi: "3.1.0",
      "x-treaty-error-envelope": "flat-error.v1",
      paths: {
        "/api/token/service": {
          post: {
            operationId: "exchangeServiceToken",
            "x-treaty-error-codes": ["invalid_credential"],
            responses: {
              "401": {
                description: "refused",
                content: {
                  "application/json": {
                    schema: { $ref: "../../common/flat-error.v1.json" },
                  },
                },
              },
            },
          },
        },
      },
    };
    const bundle = createBundle({
      "schemas/common/flat-error.v1.json": json(
        join(root, "schemas/common/flat-error.v1.json"),
      ),
      "contracts/error-codes.json": json(
        join(root, "contracts/error-codes.json"),
      ),
      [accountsDoc]: doc,
      ["fixtures/http/accounts/sample.v1.cases.json"]: { operations: {} },
    });
    const [first] = registry.crossings;
    if (!first) throw new Error("the sample registry is empty");
    const reg: Registry = {
      ...registry,
      crossings: [
        {
          ...first,
          id: "accounts.sample",
          owner: "accounts",
          contract: [accountsDoc],
        },
      ],
    };
    expect(checkOpenApi(bundle, accountsDoc, reg)).toEqual([]);
  });

  describe("a code-error.v1 API", () => {
    const accountsDoc = "schemas/http/accounts/sample.v1.openapi.json";
    const refused = {
      description: "refused",
      content: {
        "application/json": {
          schema: { $ref: "../../common/code-error.v1.json" },
        },
      },
    };
    const check = (codes: string[], gateBody: unknown) => {
      const doc = {
        openapi: "3.1.0",
        "x-treaty-error-envelope": "code-error.v1",
        "x-treaty-gate-refusals": {
          "429": {
            description: "The rate limit, before the route.",
            envelope: "code-error.v1",
            codes: ["RATE_LIMITED"],
            schema: { $ref: "../../common/code-error.v1.json" },
          },
        },
        paths: {
          "/api/matrix/link-status": {
            post: {
              operationId: "matrixLinkStatus",
              "x-treaty-error-codes": codes,
              responses: { "400": refused },
            },
          },
        },
      };
      const bundle = createBundle({
        "schemas/common/code-error.v1.json": json(
          join(root, "schemas/common/code-error.v1.json"),
        ),
        "contracts/error-codes.json": json(
          join(root, "contracts/error-codes.json"),
        ),
        [accountsDoc]: doc,
        ["fixtures/http/accounts/sample.v1.cases.json"]: {
          operations: {},
          gateRefusals: {
            "429": {
              valid: { "rate limited": gateBody },
              invalid: [{ why: "no code", body: {} }],
            },
          },
        },
      });
      const [first] = registry.crossings;
      if (!first) throw new Error("the sample registry is empty");
      const reg: Registry = {
        ...registry,
        crossings: [
          {
            ...first,
            id: "accounts.sample",
            owner: "accounts",
            contract: [accountsDoc],
          },
        ],
      };
      return checkOpenApi(bundle, accountsDoc, reg);
    };

    test("passes with code-error responses and its owner's code-error codes", () => {
      expect(check(["MATRIX_TOKEN_INVALID"], { code: "RATE_LIMITED" })).toEqual(
        [],
      );
    });

    test("refuses a flat code in it", () => {
      expect(
        check(["invalid_request"], { code: "RATE_LIMITED" }).join("\n"),
      ).toContain(
        "error code invalid_request travels in flat-error.v1, not code-error.v1",
      );
    });

    test("reads a gate refusal's code from `code`", () => {
      expect(
        check(["MATRIX_TOKEN_INVALID"], { code: "UNKNOWN_HOMESERVER" }).join(
          "\n",
        ),
      ).toContain('carries "UNKNOWN_HOMESERVER", not a code the gate names');
    });
  });

  describe("a matrix-error.v1 API", () => {
    const agentpodDoc = "schemas/http/agentpod/sample.v1.openapi.json";
    const bundleFor = (envelope: string) =>
      createBundle({
        "schemas/common/matrix-error.v1.json": json(
          join(root, "schemas/common/matrix-error.v1.json"),
        ),
        "contracts/error-codes.json": json(
          join(root, "contracts/error-codes.json"),
        ),
        [agentpodDoc]: matrixDoc(envelope),
        ["fixtures/http/agentpod/sample.v1.cases.json"]: { operations: {} },
      });
    const [first] = registry.crossings;
    if (!first) throw new Error("the sample registry is empty");
    const reg: Registry = {
      ...registry,
      crossings: [
        {
          ...first,
          id: "agentpod.sample",
          owner: "agentpod",
          consumers: ["supermessage"],
          contract: [agentpodDoc],
        },
      ],
    };

    test("passes with Matrix error responses and its owner's Matrix codes", () => {
      expect(
        checkOpenApi(bundleFor("matrix-error.v1"), agentpodDoc, reg),
      ).toEqual([]);
    });

    test("fails when the document declares another envelope", () => {
      expect(
        checkOpenApi(bundleFor("error.v1"), agentpodDoc, reg).join("\n"),
      ).toContain("an error response must be schemas/common/error.v1.json");
    });
  });

  describe("a code's envelope", () => {
    const agentpodDoc = "schemas/http/agentpod/sample.v1.openapi.json";
    const codes = {
      registry: "treaty error codes",
      version: 2,
      codes: [
        {
          code: "M_UNKNOWN_TOKEN",
          owner: "agentpod",
          envelope: "matrix-error.v1",
          status: 401,
          meaning: "unknown token",
        },
        {
          code: "not_found",
          owner: "agentpod",
          envelope: "flat-error.v1",
          status: 404,
          meaning: "no such thing",
        },
      ],
    };
    const check = (envelope: string, errorCodes: string[]) => {
      const [first] = registry.crossings;
      if (!first) throw new Error("the sample registry is empty");
      return checkOpenApi(
        createBundle({
          [`schemas/common/${envelope}.json`]: json(
            join(root, `schemas/common/${envelope}.json`),
          ),
          "contracts/error-codes.json": codes,
          [agentpodDoc]: docFor(envelope, errorCodes),
          ["fixtures/http/agentpod/sample.v1.cases.json"]: { operations: {} },
        }),
        agentpodDoc,
        {
          ...registry,
          crossings: [
            {
              ...first,
              id: "agentpod.sample",
              owner: "agentpod",
              consumers: ["superpipeline"],
              contract: [agentpodDoc],
            },
          ],
        },
      );
    };

    test("an owner's code must be recorded in the document's envelope", () => {
      expect(check("matrix-error.v1", ["not_found"]).join("\n")).toContain(
        "error code not_found travels in flat-error.v1, not matrix-error.v1",
      );
      expect(check("flat-error.v1", ["not_found"])).toEqual([]);
    });

    test("an oauth-bearer-error.v1 API names RFC 6750's codes and its owner's flat extension codes", () => {
      expect(
        check("oauth-bearer-error.v1", ["invalid_token", "not_found"]),
      ).toEqual([]);
    });

    test("an oauth-bearer-error.v1 API refuses a code that is neither RFC 6750's nor its owner's flat code", () => {
      expect(
        check("oauth-bearer-error.v1", ["invalid_grant"]).join("\n"),
      ).toContain("error code invalid_grant is not agentpod's");
      expect(
        check("oauth-bearer-error.v1", ["M_UNKNOWN_TOKEN"]).join("\n"),
      ).toContain(
        "error code M_UNKNOWN_TOKEN travels in matrix-error.v1, not flat-error.v1",
      );
    });

    test("RFC 6750's codes are not free in a suite envelope", () => {
      expect(check("flat-error.v1", ["invalid_token"]).join("\n")).toContain(
        "error code invalid_token is not agentpod's",
      );
    });
  });

  describe("a socket-error.v1 API, for local IPC only", () => {
    const salaamDoc = "schemas/http/salaam/sample.v1.openapi.json";
    const codes = {
      registry: "treaty error codes",
      version: 2,
      codes: [
        {
          code: "work_disabled",
          owner: "salaam",
          envelope: "socket-error.v1",
          status: 409,
          meaning: "strict work is off",
        },
        {
          code: "not_found",
          owner: "salaam",
          envelope: "flat-error.v1",
          status: 404,
          meaning: "a flat code",
        },
      ],
    };
    const check = (kind: "http" | "ipc", errorCodes: string[]) => {
      const [first] = registry.crossings;
      if (!first) throw new Error("the sample registry is empty");
      return checkOpenApi(
        createBundle({
          "schemas/common/socket-error.v1.json": json(
            join(root, "schemas/common/socket-error.v1.json"),
          ),
          "contracts/error-codes.json": codes,
          [salaamDoc]: docFor("socket-error.v1", errorCodes),
          ["fixtures/http/salaam/sample.v1.cases.json"]: { operations: {} },
        }),
        salaamDoc,
        {
          ...registry,
          crossings: [
            {
              ...first,
              id: "agentpod.sample",
              owner: "agentpod",
              consumers: ["salaam"],
              kind,
              contract: [salaamDoc],
            },
          ],
        },
      );
    };

    test("passes with socket-error responses, its owner's codes and an ipc crossing", () => {
      expect(check("ipc", ["work_disabled"])).toEqual([]);
    });

    test("is refused when only an http crossing names it", () => {
      expect(check("http", ["work_disabled"]).join("\n")).toContain(
        "which is for local IPC only: it must be named by an ipc crossing",
      );
    });

    test("names only codes recorded in socket-error.v1", () => {
      expect(check("ipc", ["not_found"]).join("\n")).toContain(
        "error code not_found travels in flat-error.v1, not socket-error.v1",
      );
    });
  });

  test("refuses an http API named only by an ipc crossing", () => {
    const [first] = registry.crossings;
    if (!first) throw new Error("the sample registry is empty");
    const problems = checkOpenApi(bundleWith(), DOC, {
      ...registry,
      crossings: [{ ...first, kind: "ipc" }],
    });
    expect(problems.join("\n")).toContain("is not named by an http crossing");
  });

  test("refuses an error response in another envelope than the document declares", () => {
    const problems = checkOpenApi(
      bundleWith({
        in: "doc",
        path: ["x-treaty-error-envelope"],
        to: "flat-error.v1",
      }),
      DOC,
      registry,
    );
    expect(problems.join("\n")).toContain(
      "an error response must be schemas/common/flat-error.v1.json",
    );
  });

  test("refuses an envelope treaty does not define", () => {
    const problems = checkOpenApi(
      bundleWith({
        in: "doc",
        path: ["x-treaty-error-envelope"],
        to: "problem+json",
      }),
      DOC,
      registry,
    );
    expect(problems.join("\n")).toContain("x-treaty-error-envelope");
  });

  test("refuses a document no http crossing names", () => {
    const problems = checkOpenApi(bundleWith(), DOC, {
      ...registry,
      crossings: [],
    });
    expect(problems.join("\n")).toContain("is not named by an http crossing");
  });

  test("refuses an API whose cases file is missing", () => {
    const bundle = createBundle({ [DOC]: sampleDoc });
    expect(checkOpenApi(bundle, DOC, registry).join("\n")).toContain(
      `${CASES} is missing`,
    );
  });
});
