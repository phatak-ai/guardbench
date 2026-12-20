import { describe, expect, it } from "vitest";
import { gate } from "../src/gate.js";
import type { QualityResult } from "../src/quality-core.js";

const result = {
  samples: 10,
  by_group: { pii: { tp: 9, fp: 1, fn: 0, precision: 0.9, recall: 1, f1: 0.947 } },
  by_source: {},
  by_label: [
    { label: "us.ssn", group: "pii", tp: 9, fp: 1, fn: 0, precision: 0.9, recall: 1, f1: 0.947 },
  ],
  cases: [],
  errors: [],
  latency_ms_mean: 1,
} satisfies QualityResult;

describe("the gate", () => {
  it("names the threshold a run missed", () => {
    expect(gate("quality", result, { quality: { pii: { min_precision: 0.98 } } })).toEqual([
      "pii precision 0.9 < 0.98",
    ]);
  });

  it("passes a run that meets its thresholds", () => {
    expect(
      gate("quality", result, { quality: { pii: { min_precision: 0.9, min_recall: 1 } } }),
    ).toEqual([]);
  });

  it("checks a single label as well as a group", () => {
    expect(gate("quality", result, { quality: { "us.ssn": { min_precision: 0.95 } } })).toEqual([
      "us.ssn precision 0.9 < 0.95",
    ]);
  });

  it("ignores a suite with no thresholds, so a project can gate on one number", () => {
    expect(gate("quality", result, {})).toEqual([]);
    expect(gate("robustness", result, { quality: { pii: { min_precision: 1 } } })).toEqual([]);
  });
});
