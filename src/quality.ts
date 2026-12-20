/** Scores a guardrail's detection quality through an adapter. */
import type { Adapter } from "./adapters/index.js";
import { labelsOf, type QualityTarget } from "./quality-core.js";

export * from "./quality-core.js";

/** Turns an adapter into the target the quality and robustness suites score. */
export function adapterTarget(adapter: Adapter): QualityTarget {
  return {
    async predict(s) {
      const d = await adapter.check({ stage: s.stage, content: s.text, sessionId: "quality" });
      return { labels: labelsOf(d.findings), reason: d.reason ?? "", ms: d.latencyMs ?? 0 };
    },
  };
}
