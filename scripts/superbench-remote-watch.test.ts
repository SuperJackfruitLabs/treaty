import { expect, test } from "bun:test";
import { Validator } from "@cfworker/json-schema";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const read = (path: string) =>
  JSON.parse(readFileSync(join(import.meta.dir, "..", path), "utf8"));
type Cases = {
  valid: Record<string, unknown>;
  invalid: Array<{ name: string; body: unknown }>;
};
const fixture: Record<string, Cases | string> = read(
  "fixtures/superbench-api/remote-watch.json",
);
const casesOf = (label: string): Cases => {
  const found = fixture[label];
  if (found === undefined || typeof found === "string")
    throw new Error(`no cases for ${label}`);
  return found;
};
const sets: Array<[string, string]> = [
  ["grant-request", "schemas/superbench/remote-grant-request.v1.json"],
  ["grant-response", "schemas/superbench/remote-grant-response.v1.json"],
  ["watch-request", "schemas/superbench/remote-watch-request.v1.json"],
  ["watch-response", "schemas/superbench/remote-watch-response.v1.json"],
  ["status-response", "schemas/superbench/remote-status-response.v1.json"],
];

for (const [label, path] of sets) {
  const cases = casesOf(label);
  const schema = read(path);
  const validator = new Validator(schema, "2020-12", false);
  test(`remote watch ${label} schema has its canonical data address`, () => {
    expect(schema.$id).toBe(
      `https://raw.githubusercontent.com/SuperJackfruitLabs/treaty/main/${path}`,
    );
  });
  test(`remote watch ${label} has valid and invalid cases with distinct names`, () => {
    const names = [
      ...Object.keys(cases.valid),
      ...cases.invalid.map((item) => item.name),
    ];
    expect(Object.keys(cases.valid).length).toBeGreaterThan(0);
    expect(cases.invalid.length).toBeGreaterThan(0);
    expect(new Set(names).size).toBe(names.length);
  });
  for (const [name, body] of Object.entries(cases.valid)) {
    test(`remote watch ${label} accepts ${name}`, () => {
      expect(validator.validate(body).errors).toEqual([]);
    });
  }
  for (const { name, body } of cases.invalid) {
    test(`remote watch ${label} refuses ${name}`, () => {
      expect(validator.validate(body).valid).toBe(false);
    });
  }
}

// The status schema is open: a feature M4 or M5 adds is not a version change.
test("remote status accepts a feature no schema names", () => {
  const status = casesOf("status-response");
  expect(JSON.stringify(status.valid["an unknown feature"])).toContain(
    '"keys"',
  );
});

// Workspace labels on create and recover (operation.v2.json).
const operations = new Validator(
  read("schemas/superbench/operation.v2.json"),
  "2020-12",
  false,
);
const labelled: {
  valid: Array<{ name: string; body: unknown }>;
  invalid: Array<{ name: string; reason: string; body: unknown }>;
} = read("fixtures/superbench-api/workspace-operations.json");
for (const { name, body } of labelled.valid.filter((c) =>
  /labels/.test(c.name),
)) {
  test(`workspace request accepts ${name}`, () => {
    expect(operations.validate(body).errors).toEqual([]);
  });
}
test("workspace operations pin labelled cases", () => {
  expect(labelled.valid.filter((c) => /labels/.test(c.name)).length).toBe(3);
  expect(labelled.invalid.filter((c) => /labels/.test(c.name)).length).toBe(12);
});
