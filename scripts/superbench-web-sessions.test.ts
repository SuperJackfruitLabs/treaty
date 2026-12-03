import { expect, test } from "bun:test";
import { Validator } from "@cfworker/json-schema";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const read = (path: string) =>
  JSON.parse(readFileSync(join(import.meta.dir, "..", path), "utf8"));
type Cases = {
  valid: Record<string, unknown>;
  invalid: Array<{ name: string; why: string; body: unknown }>;
};
const fixture: Record<string, Cases | string> = read(
  "fixtures/superbench-api/web-sessions.json",
);
const casesOf = (label: string): Cases => {
  const found = fixture[label];
  if (found === undefined || typeof found === "string")
    throw new Error(`no cases for ${label}`);
  return found;
};
const sets: Array<[string, string]> = [
  ["request", "schemas/superbench/web-session-request.v1.json"],
  ["response", "schemas/superbench/web-session-response.v1.json"],
  ["config-response", "schemas/superbench/web-config-response.v1.json"],
];

for (const [label, path] of sets) {
  const cases = casesOf(label);
  const schema = read(path);
  const validator = new Validator(schema, "2020-12", false);
  test(`web session ${label} schema has its canonical data address`, () => {
    expect(schema.$id).toBe(
      `https://raw.githubusercontent.com/SuperJackfruitLabs/treaty/main/${path}`,
    );
  });
  test(`web session ${label} has valid and invalid cases with distinct names`, () => {
    const names = [
      ...Object.keys(cases.valid),
      ...cases.invalid.map((item) => item.name),
    ];
    expect(Object.keys(cases.valid).length).toBeGreaterThan(0);
    expect(cases.invalid.length).toBeGreaterThan(0);
    expect(new Set(names).size).toBe(names.length);
  });
  for (const [name, body] of Object.entries(cases.valid)) {
    test(`web session ${label} accepts ${name}`, () => {
      expect(validator.validate(body).errors).toEqual([]);
    });
  }
  for (const { name, why, body } of cases.invalid) {
    test(`web session ${label} refuses ${name} (${why})`, () => {
      expect(validator.validate(body).valid).toBe(false);
    });
  }
}

test("a web session reply never carries a token or a key", () => {
  for (const [, path] of sets) {
    const shape = JSON.stringify(read(path));
    expect(shape).not.toMatch(/"(?:client_secret|refresh_token|lease_token)"/);
  }
  const response = JSON.stringify(
    read("schemas/superbench/web-session-response.v1.json").$defs,
  );
  expect(response).not.toContain('"id_token"');
});

test("every closed object in the web session contracts refuses unknown fields", () => {
  const open: string[] = [];
  const walk = (node: unknown, at: string) => {
    if (Array.isArray(node)) node.forEach((n, i) => walk(n, `${at}/${i}`));
    else if (node !== null && typeof node === "object") {
      const o = new Map(Object.entries(node));
      if (o.get("type") === "object" && o.get("additionalProperties") !== false)
        open.push(at);
      for (const [k, v] of o) walk(v, `${at}/${k}`);
    }
  };
  for (const [, path] of sets) walk(read(path), path);
  expect(open).toEqual([]);
});

// Superbench-Web-Source travels as a header, so its shape is $defs/source of the request.
const source = new Validator(
  {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    ...read("schemas/superbench/web-session-request.v1.json").$defs.source,
  },
  "2020-12",
  false,
);
const sources = casesOf("source");
for (const [name, value] of Object.entries(sources.valid))
  test(`web source accepts ${name}`, () => {
    expect(source.validate(value).errors).toEqual([]);
  });
for (const { name, why, body } of sources.invalid)
  test(`web source refuses ${name} (${why})`, () => {
    expect(source.validate(body).valid).toBe(false);
  });

test("the status row's source has the header's shape", () => {
  const status = read("schemas/superbench/remote-status-response.v1.json");
  expect(status.$defs.webSession.properties.source).toEqual(
    read("schemas/superbench/web-session-request.v1.json").$defs.source,
  );
});
