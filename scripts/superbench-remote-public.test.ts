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
  "fixtures/superbench-api/remote-public.json",
);
const casesOf = (label: string): Cases => {
  const found = fixture[label];
  if (found === undefined || typeof found === "string")
    throw new Error(`no cases for ${label}`);
  return found;
};
const sets: Array<[string, string]> = [
  ["status-response", "schemas/superbench/remote-status-response.v1.json"],
  [
    "credential-response",
    "schemas/superbench/remote-credential-response.v1.json",
  ],
  ["watch-response", "schemas/superbench/remote-watch-response.v1.json"],
  ["door-response", "schemas/superbench/remote-door-response.v1.json"],
];

for (const [label, path] of sets) {
  const cases = casesOf(label);
  const schema = read(path);
  const validator = new Validator(schema, "2020-12", false);
  test(`remote public ${label} schema has its canonical data address`, () => {
    expect(schema.$id).toBe(
      `https://raw.githubusercontent.com/SuperJackfruitLabs/treaty/main/${path}`,
    );
  });
  test(`remote public ${label} has valid and invalid cases with distinct names`, () => {
    const names = [
      ...Object.keys(cases.valid),
      ...cases.invalid.map((item) => item.name),
    ];
    expect(Object.keys(cases.valid).length).toBeGreaterThan(0);
    expect(cases.invalid.length).toBeGreaterThan(0);
    expect(new Set(names).size).toBe(names.length);
  });
  for (const [name, body] of Object.entries(cases.valid)) {
    test(`remote public ${label} accepts ${name}`, () => {
      expect(validator.validate(body).errors).toEqual([]);
    });
  }
  for (const { name, body } of cases.invalid) {
    test(`remote public ${label} refuses ${name}`, () => {
      expect(validator.validate(body).valid).toBe(false);
    });
  }
}

test("every reply schema gives public_address the pattern of its address", () => {
  for (const [, path] of sets) {
    const schema = read(path);
    const shape = JSON.stringify(schema);
    const patterns = [
      ...shape.matchAll(
        /"(?:public_)?address":\{"type":"string","minLength":1,"pattern":("(?:[^"\\]|\\.)*")\}/g,
      ),
    ].map((m) => m[1]);
    // status declares only public_address; the others declare both, equal, and neither required
    expect(new Set(patterns).size).toBe(1);
    expect(shape).not.toMatch(/"required":\[[^\]]*"public_address"/);
  }
});
