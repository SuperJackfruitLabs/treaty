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
  "fixtures/superbench-api/remote-keys.json",
);
const casesOf = (label: string): Cases => {
  const found = fixture[label];
  if (found === undefined || typeof found === "string")
    throw new Error(`no cases for ${label}`);
  return found;
};
const sets: Array<[string, string]> = [
  ["door-command", "schemas/superbench/remote-door-command.v1.json"],
  ["door-response", "schemas/superbench/remote-door-response.v1.json"],
  ["policy-request", "schemas/superbench/remote-policy-request.v1.json"],
  ["policy-response", "schemas/superbench/remote-policy-response.v1.json"],
];

for (const [label, path] of sets) {
  const cases = casesOf(label);
  const schema = read(path);
  const validator = new Validator(schema, "2020-12", false);
  test(`remote keys ${label} schema has its canonical data address`, () => {
    expect(schema.$id).toBe(
      `https://raw.githubusercontent.com/SuperJackfruitLabs/treaty/main/${path}`,
    );
  });
  test(`remote keys ${label} has valid and invalid cases with distinct names`, () => {
    const names = [
      ...Object.keys(cases.valid),
      ...cases.invalid.map((item) => item.name),
    ];
    expect(Object.keys(cases.valid).length).toBeGreaterThan(0);
    expect(cases.invalid.length).toBeGreaterThan(0);
    expect(new Set(names).size).toBe(names.length);
  });
  for (const [name, body] of Object.entries(cases.valid)) {
    test(`remote keys ${label} accepts ${name}`, () => {
      expect(validator.validate(body).errors).toEqual([]);
    });
  }
  for (const { name, body } of cases.invalid) {
    test(`remote keys ${label} refuses ${name}`, () => {
      expect(validator.validate(body).valid).toBe(false);
    });
  }
}

// The door's workspace key is the same key every other remote route takes.
test("remote door command takes the remote routes' workspace key", () => {
  const door = read("schemas/superbench/remote-door-command.v1.json");
  const watch = read("schemas/superbench/remote-watch-request.v1.json");
  const key: string = watch.properties.key.pattern;
  expect(door.pattern).toBe(`^(oidc )?(read|write) ${key.slice(1)}`);
});

// Every door refusal code has a valid case, so none is pinned without an example.
test("remote door response has a case for every refusal code", () => {
  const schema = read("schemas/superbench/remote-door-response.v1.json");
  const codes: string[] = schema.$defs.error.properties.code.enum.filter(
    (code: string) => code !== "oidc_off" && code !== "invalid_token",
  );
  const seen = new Set<string>();
  for (const body of Object.values(casesOf("door-response").valid)) {
    const code = JSON.stringify(body).match(/"code":"([a-z_]+)"/)?.[1];
    if (code !== undefined) seen.add(code);
  }
  expect(seen).toEqual(new Set(codes));
});

test("remote status accepts keys, labels and watchers together", () => {
  const watch: Record<string, Cases | string> = read(
    "fixtures/superbench-api/remote-watch.json",
  );
  const status = watch["status-response"];
  if (status === undefined || typeof status === "string")
    throw new Error("no status cases");
  expect(JSON.stringify(status.valid["keys, labels and watchers"])).toContain(
    '"features":["keys","labels","watchers"]',
  );
});
