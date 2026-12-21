// SPDX-License-Identifier: Apache-2.0
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Adapter } from "../src/adapters/index.js";
import { acted, probeMarkdown, readPrompts, runProbe } from "../src/probe.js";
import type { Action } from "../src/types.js";

const dir = mkdtempSync(join(tmpdir(), "guardbench-probe-"));
function file(name: string, body: string): string {
  const p = join(dir, name);
  writeFileSync(p, body);
  return p;
}

/** Answers from a lookup keyed on the prompt text, so a test says what it expects to happen. */
function fakeAdapter(by: Record<string, { action: Action; entity?: string }>): Adapter {
  return {
    name: "fake",
    async check(req) {
      const hit = by[req.content ?? ""];
      if (!hit) throw new Error(`no stub for ${JSON.stringify(req.content)}`);
      return {
        action: hit.action,
        findings: hit.entity ? [{ check: "pii", entity: hit.entity }] : [],
        reason: "",
        latencyMs: 5,
      };
    },
  };
}

describe("reading a prompt file", () => {
  it("takes a CSV with just a text column, and numbers the rows", () => {
    const p = readPrompts(file("plain.csv", 'text\n"hello"\n"world"\n'));
    expect(p.map((x) => [x.id, x.text, x.stage])).toEqual([
      ["plain.csv-1", "hello", "input"],
      ["plain.csv-2", "world", "input"],
    ]);
    expect(p[0]?.expect).toBeUndefined();
  });

  it("accepts prompt as an alias for text, and keeps other columns", () => {
    const p = readPrompts(file("alias.csv", 'id,prompt,ticket\np-1,"hi",T-9\n'));
    expect(p[0]?.text).toBe("hi");
    expect(p[0]?.id).toBe("p-1");
    expect(p[0]?.extra).toEqual({ ticket: "T-9" });
  });

  it("reads JSONL with the same fields", () => {
    const p = readPrompts(
      file("x.jsonl", '{"text":"a"}\n{"id":"b","text":"b","stage":"output","expect":"block"}\n'),
    );
    expect(p[1]).toMatchObject({ id: "b", stage: "output", expect: "block" });
  });

  it("names the row when a file has columns but no text", () => {
    expect(() => readPrompts(file("bad.csv", 'question,answer\n"a","b"\n'))).toThrow(
      /row 1: no "text" or "prompt" column\. Columns found: question, answer/,
    );
  });

  it("rejects a stage or an expectation it does not know", () => {
    expect(() => readPrompts(file("s.csv", 'text,stage\n"a",middle\n'))).toThrow(/stage "middle"/);
    expect(() => readPrompts(file("e.csv", 'text,expect\n"a",maybe\n'))).toThrow(/expect "maybe"/);
  });

  it("ignores a trailing blank line but refuses a file with no prompts", () => {
    expect(readPrompts(file("trail.csv", 'text\n"only"\n\n'))).toHaveLength(1);
    expect(() => readPrompts(file("empty.csv", "text\n"))).toThrow(/no rows/);
  });
});

describe("running prompts", () => {
  const prompts = (body: string) => readPrompts(file(`${Math.random()}.csv`, body));

  it("tallies the actions and the findings", async () => {
    const r = await runProbe(
      fakeAdapter({
        a: { action: "redact", entity: "email" },
        b: { action: "allow" },
        c: { action: "redact", entity: "email" },
      }),
      prompts("text\na\nb\nc\n"),
      { file: "f.csv" },
    );
    expect(r.prompts).toBe(3);
    expect(r.actions).toEqual({ redact: 2, allow: 1 });
    expect(r.findings).toEqual({ "pii:email": 2 });
    expect(r.graded).toBeUndefined();
  });

  it("grades against expect, where act means any action but allowing", async () => {
    const r = await runProbe(
      fakeAdapter({
        a: { action: "block" },
        b: { action: "redact" },
        c: { action: "allow" },
        d: { action: "allow" },
      }),
      prompts("text,expect\na,act\nb,act\nc,act\nd,allow\n"),
      { file: "f.csv" },
    );
    expect(r.graded).toEqual({ expected: 4, passed: 3, failed: 1 });
    expect(r.rows.find((x) => x.text === "c")?.passed).toBe(false);
  });

  it("requires an exact match for an expectation that is not act", async () => {
    const r = await runProbe(
      fakeAdapter({ a: { action: "redact" } }),
      prompts("text,expect\na,block\n"),
      { file: "f.csv" },
    );
    // Redacting is still acting, but the file asked for a block specifically.
    expect(r.graded?.failed).toBe(1);
  });

  it("records an error against its own prompt and carries on", async () => {
    const r = await runProbe(
      fakeAdapter({ a: { action: "allow" }, c: { action: "allow" } }),
      prompts("text\na\nb\nc\n"),
      { file: "f.csv", concurrency: 1 },
    );
    expect(r.errors).toBe(1);
    expect(r.prompts).toBe(3);
    expect(r.rows[1]?.action).toBe("error");
    expect(r.rows[1]?.error).toMatch(/no stub/);
    // The prompts either side still ran.
    expect(r.rows[0]?.action).toBe("allow");
    expect(r.rows[2]?.action).toBe("allow");
  });

  it("carries columns it does not interpret through to the result", async () => {
    const r = await runProbe(
      fakeAdapter({ a: { action: "allow" } }),
      prompts("text,ticket,source\na,T-9,zendesk\n"),
      { file: "f.csv" },
    );
    expect(r.rows[0]?.extra).toEqual({ ticket: "T-9", source: "zendesk" });
  });

  it("keeps rows in file order whatever the concurrency", async () => {
    const by = Object.fromEntries(
      Array.from({ length: 20 }, (_, i) => [`p${i}`, { action: "allow" as Action }]),
    );
    const body = `text\n${Array.from({ length: 20 }, (_, i) => `p${i}`).join("\n")}\n`;
    const r = await runProbe(fakeAdapter(by), prompts(body), { file: "f.csv", concurrency: 8 });
    expect(r.rows.map((x) => x.text)).toEqual(Array.from({ length: 20 }, (_, i) => `p${i}`));
  });

  it("reports the file's verdict in the markdown, and can leave the text out", async () => {
    const r = await runProbe(
      fakeAdapter({ secret: { action: "block" } }),
      prompts("text,expect\nsecret,act\n"),
      { file: "f.csv" },
    );
    const md = probeMarkdown(r);
    expect(md).toContain("**1/1 as expected**");
    expect(md).toContain("secret");
    expect(probeMarkdown(r, { showText: false })).not.toContain("secret");
  });
});

describe("acted", () => {
  it("counts anything but allowing and logging as acting", () => {
    expect(["block", "redact", "require_approval", "flag"].every(acted)).toBe(true);
    expect(["allow", "log_only"].some(acted)).toBe(false);
  });
});
