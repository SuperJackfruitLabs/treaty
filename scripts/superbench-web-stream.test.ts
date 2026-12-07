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
  const max = read("schemas/superbench/web-stream-response.v1.json").oneOf[0]
    .properties.data.maxLength;
  expect(max).toBe(Math.ceil((256 << 10) / 3) * 4);
});

// The size bound is tested here, not with a fixture blob.
const response = new Validator(
  read("schemas/superbench/web-stream-response.v1.json"),
  "2020-12",
  false,
);
const reply = (data: string) => ({
  version: "superbench.web-stream.v1",
  cursor: 0,
  start: 0,
  gap: false,
  data,
  live: true,
  watchers: { count: 0, principals: [] },
});
test("a reply carrying 256 KiB raw validates", () => {
  const data = Buffer.alloc(262144).toString("base64");
  expect(data.length).toBe(349528);
  expect(response.validate(reply(data)).errors).toEqual([]);
});
test("a reply over 256 KiB fails on length alone", () => {
  const data = Buffer.alloc(262147).toString("base64");
  expect(data.length).toBe(349532);
  const schema = read("schemas/superbench/web-stream-response.v1.json");
  expect(new RegExp(schema.oneOf[0].properties.data.pattern).test(data)).toBe(
    true,
  );
  expect(response.validate(reply(data)).valid).toBe(false);
});

test("a refusal names one of the five codes and a success carries no ok", () => {
  const schema = read("schemas/superbench/web-stream-response.v1.json");
  expect(schema.oneOf[1].properties.error.properties.code.enum).toEqual([
    "invalid_request",
    "forbidden",
    "not_found",
    "unavailable",
    "busy",
  ]);
  expect(schema.oneOf[0].properties.ok).toBeUndefined();
});

test("every valid success reply has cursor minus start equal to its data length", () => {
  const successes = Object.entries(casesOf("response").valid).filter(
    ([, b]) => !Object.hasOwn(Object(b), "ok"),
  );
  expect(successes.length).toBeGreaterThan(0);
  for (const [name, b] of successes) {
    const { cursor, start, data } = Object(b);
    const bytes = Buffer.from(String(data), "base64").length;
    expect([name, Number(cursor) - Number(start)]).toEqual([name, bytes]);
  }
});
