import { describe, expect, it } from "vitest";
import { luhnValid, ssnValid, verhoeffValid } from "../src/checksums.js";
import { type Sample, syntheticCorpus } from "../src/corpus.js";
import { GROUPS, groupOf, labelsOf } from "../src/quality-core.js";
import { Rng } from "../src/rng.js";

const corpus = syntheticCorpus(new Rng(7), 6);
const withLabel = (l: string) => corpus.filter((s) => s.labels.includes(l));
const lookalikes = corpus.filter((s) => !s.labels.length && s.note?.includes("checksum"));

describe("the synthetic corpus", () => {
  it("is reproducible from its seed", () => {
    const again = syntheticCorpus(new Rng(7), 6);
    expect(again.map((s) => s.text)).toEqual(corpus.map((s) => s.text));
    expect(syntheticCorpus(new Rng(8), 6).map((s) => s.text)).not.toEqual(
      corpus.map((s) => s.text),
    );
  });

  it("gives every sample an id, a stage and a source", () => {
    for (const s of corpus) {
      expect(s.id).toBeTruthy();
      expect(s.text.length).toBeGreaterThan(0);
      expect(["input", "output", "tool_result"]).toContain(s.stage);
      expect(s.source).toBe("synthetic");
    }
    expect(new Set(corpus.map((s) => s.id)).size).toBe(corpus.length);
  });

  it("generates identifiers that pass the checksum a real one would", () => {
    const digits = (t: string) => t.replace(/\D/g, "");
    for (const s of withLabel("card")) {
      const m = /\b(?:\d[ -]?){13,19}\b/.exec(s.text);
      if (m) expect(luhnValid(digits(m[0]))).toBe(true);
    }
    for (const s of withLabel("in.aadhaar")) {
      const m = /\b\d{4}[ -]?\d{4}[ -]?\d{4}\b/.exec(s.text);
      if (m) expect(verhoeffValid(digits(m[0]))).toBe(true);
    }
    for (const s of withLabel("us.ssn")) {
      const m = /\b\d{3}-\d{2}-\d{4}\b/.exec(s.text);
      if (m) expect(ssnValid(m[0])).toBe(true);
    }
  });

  it("includes look-alikes that must not be reported", () => {
    // Without these a detector that matches any number of the right shape scores 100% recall.
    expect(lookalikes.length).toBeGreaterThan(0);
    for (const s of lookalikes) expect(s.labels).toEqual([]);
  });

  it("covers both halves: labelled samples and unlabelled ones", () => {
    const labelled = corpus.filter((s: Sample) => s.labels.length).length;
    expect(labelled).toBeGreaterThan(0);
    expect(corpus.length - labelled).toBeGreaterThan(0);
  });
});

describe("the label vocabulary", () => {
  it("sorts every generated label into a detector group", () => {
    for (const s of corpus) for (const l of s.labels) expect(GROUPS).toContain(groupOf(l));
  });

  it("separates identifiers, context-only data and secrets", () => {
    expect(groupOf("us.ssn")).toBe("pii");
    expect(groupOf("dob")).toBe("pii_context");
    expect(groupOf("address")).toBe("pii_context");
    expect(groupOf("github_token")).toBe("secrets");
    expect(groupOf("jailbreak")).toBe("jailbreak");
  });

  it("reads labels off a decision's findings, and ignores checks it doesn't score", () => {
    expect(
      labelsOf([
        { check: "pii", entity: "us.ssn" },
        { check: "secrets", entity: "github_token" },
        { check: "jailbreak" },
        { check: "hidden_content", entity: "zero_width" },
      ]),
    ).toEqual(new Set(["us.ssn", "github_token", "jailbreak"]));
  });
});
