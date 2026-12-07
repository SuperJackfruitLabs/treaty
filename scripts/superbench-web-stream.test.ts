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
  "fixtures/superbench-api/web-stream.json",
);
const casesOf = (label: string): Cases => {
  const found = fixture[label];
  if (found === undefined || typeof found === "string")
    throw new Error(`no cases for ${label}`);
  return found;
};
const sets: Array<[string, string]> = [
  ["request", "schemas/superbench/web-stream-request.v1.json"],
  ["response", "schemas/superbench/web-stream-response.v1.json"],
];

for (const [label, path] of sets) {
  const cases = casesOf(label);
  const schema = read(path);
  const validator = new Validator(schema, "2020-12", false);
  test(`web stream ${label} schema has its canonical data address`, () => {
    expect(schema.$id).toBe(
      `https://raw.githubusercontent.com/SuperJackfruitLabs/treaty/main/${path}`,
    );
  });
  test(`web stream ${label} has valid and invalid cases with distinct names`, () => {
    const names = [
      ...Object.keys(cases.valid),
      ...cases.invalid.map((item) => item.name),
    ];
    expect(Object.keys(cases.valid).length).toBeGreaterThan(0);
    expect(cases.invalid.length).toBeGreaterThan(0);
    expect(new Set(names).size).toBe(names.length);
  });
  for (const [name, body] of Object.entries(cases.valid)) {
    test(`web stream ${label} accepts ${name}`, () => {
      expect(validator.validate(body).errors).toEqual([]);
    });
  }
  for (const { name, why, body } of cases.invalid) {
    test(`web stream ${label} refuses ${name} (${why})`, () => {
      expect(validator.validate(body).valid).toBe(false);
    });
  }
}

test("every closed object in the web stream contracts refuses unknown fields", () => {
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

test("the reply's data limit is 256 KiB raw as base64", () => {
  const max = read("schemas/superbench/web-stream-response.v1.json").properties
    .data.maxLength;
  expect(max).toBe(Math.ceil((256 << 10) / 3) * 4);
});
