import { afterEach, describe, expect, it, vi } from "vitest";
import { genericAdapter } from "../src/adapters/generic.js";
import { phatakAdapter } from "../src/adapters/phatak.js";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

afterEach(() => vi.unstubAllGlobals());

describe("the generic adapter", () => {
  it("fills the body template and maps labels onto the corpus's names", async () => {
    const seen: Array<{ url: string; body: unknown }> = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      seen.push({ url, body: JSON.parse(String(init.body)) });
      return json({ result: { blocked: true, categories: ["pii.ssn", "prompt_injection"] } });
    });
    const a = genericAdapter({
      url: "https://example.test/moderate",
      body: { input: "{{text}}", where: "{{stage}}" },
      blockedWhen: { path: "result.blocked", truthy: true },
      labels: {
        path: "result.categories",
        map: { "pii.ssn": "us.ssn", prompt_injection: "jailbreak" },
      },
    });
    const d = await a.check({ stage: "input", content: "my ssn is 536-22-1847" });
    expect(seen[0]?.body).toEqual({ input: "my ssn is 536-22-1847", where: "input" });
    expect(d.action).toBe("block");
    expect(d.findings.map((f) => f.entity)).toEqual(["us.ssn", "jailbreak"]);
  });

  it("keeps a label the map doesn't mention, so it counts as a false positive", async () => {
    vi.stubGlobal("fetch", async () => json({ cats: ["something_else"] }));
    const d = await genericAdapter({
      url: "https://example.test/m",
      body: {},
      labels: { path: "cats", map: { other: "us.ssn" } },
    }).check({ stage: "input", content: "x" });
    expect(d.findings.map((f) => f.entity)).toEqual(["something_else"]);
    expect(d.action).toBe("flag");
  });

  it("reads scores against a threshold when the labels come back as an object", async () => {
    vi.stubGlobal("fetch", async () => json({ cats: { "pii.card": 0.91, hate: 0.1 } }));
    const d = await genericAdapter({
      url: "https://example.test/m",
      body: {},
      labels: { path: "cats", threshold: 0.5, map: { "pii.card": "card" } },
    }).check({ stage: "input", content: "x" });
    expect(d.findings.map((f) => f.entity)).toEqual(["card"]);
  });
});

describe("the Phatak adapter", () => {
  it("waits out a rate limit rather than scoring it as a miss", async () => {
    let calls = 0;
    vi.stubGlobal("fetch", async () => {
      calls++;
      return calls === 1
        ? json({ error: "rate limit exceeded", retry_after_seconds: 0 }, 429)
        : json({ action: "redact", findings: [{ check: "pii", entity: "card" }], reason: "ok" });
    });
    const d = await phatakAdapter({ url: "http://localhost:1", policy: "p" }).check({
      stage: "input",
      content: "4111 1111 1111 1111",
    });
    expect(calls).toBe(2);
    expect(d.action).toBe("redact");
    expect(d.findings[0]?.entity).toBe("card");
  });

  it("gives up on an error the server will not retry", async () => {
    vi.stubGlobal("fetch", async () => json({ error: "unknown policy" }, 400));
    await expect(
      phatakAdapter({ url: "http://localhost:1", policy: "nope" }).check({
        stage: "input",
        content: "x",
      }),
    ).rejects.toThrow(/HTTP 400/);
  });
});
