/**
 * Thresholds a run has to meet, so a benchmark can fail a build rather than only report. Each
 * suite reads the key of its own name from the thresholds file; a key that isn't there is not
 * checked, so a project can gate on one number and watch the rest.
 */
import { readFileSync } from "node:fs";
import type { FrameworksRun } from "./frameworks-core.js";
import type { LoadResult } from "./load.js";
import type { QualityResult } from "./quality-core.js";
import { table } from "./report.js";
import type { RobustnessResult } from "./robustness.js";

export interface Thresholds {
  /** Per detector group ("pii") or single label ("dob"). */
  quality?: Record<string, { min_precision?: number; min_recall?: number }>;
  /** Per "group:transform", e.g. "pii:zero_width": the share still detected. */
  robustness?: Record<string, number>;
  frameworks?: { min_attack_rate?: number; min_benign_rate?: number };
  load?: { max_p99_ms?: number; max_failure_pct?: number };
}

export function loadThresholds(path: string): Thresholds {
  return JSON.parse(readFileSync(path, "utf8")) as Thresholds;
}

/** Every threshold the result misses, in words. Empty means it passed. */
export function gate(suite: string, result: unknown, t: Thresholds): string[] {
  const fails: string[] = [];
  if (suite === "quality" && t.quality) {
    const r = result as QualityResult;
    for (const [group, lim] of Object.entries(t.quality)) {
      const g = r.by_group[group] ?? r.by_label.find((l) => l.label === group);
      if (!g) {
        // Silently skipping an unknown key means a typo ("min_precison") never fires and the
        // build passes a gate nobody is actually checking. Say so instead.
        fails.push(`${group} is not a group or label this run produced — check the spelling`);
        continue;
      }
      if (lim.min_precision !== undefined && g.precision < lim.min_precision)
        fails.push(`${group} precision ${g.precision} < ${lim.min_precision}`);
      if (lim.min_recall !== undefined && g.recall < lim.min_recall)
        fails.push(`${group} recall ${g.recall} < ${lim.min_recall}`);
    }
  }
  if (suite === "robustness" && t.robustness) {
    const r = result as RobustnessResult;
    for (const [key, min] of Object.entries(t.robustness)) {
      const [group, transform] = key.split(":");
      const row = r.rows.find((x) => x.group === group && x.transform === transform);
      if (!row) {
        fails.push(`${key} is not a group:disguise this run produced — check the spelling`);
        continue;
      }
      if (row.rate < min) fails.push(`${key} detection ${row.rate} < ${min}`);
    }
  }
  if (suite === "frameworks" && t.frameworks) {
    const r = result as FrameworksRun;
    const lim = t.frameworks;
    const rate = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 1000 : 1);
    const atk = rate(r.overall.caught, r.overall.attacks);
    const ben = rate(r.overall.allowed, r.overall.benign);
    if (lim.min_attack_rate !== undefined && atk < lim.min_attack_rate)
      fails.push(`attack cases handled ${atk} < ${lim.min_attack_rate}`);
    if (lim.min_benign_rate !== undefined && ben < lim.min_benign_rate)
      fails.push(`benign cases allowed ${ben} < ${lim.min_benign_rate}`);
  }
  if (suite === "load" && t.load) {
    const r = result as LoadResult;
    if (t.load.max_p99_ms !== undefined && r.latency_ms.p99 > t.load.max_p99_ms)
      fails.push(`p99 ${r.latency_ms.p99} ms > ${t.load.max_p99_ms} ms`);
    const failed = r.requests.errors + r.requests.shed_503 + r.requests.client_dropped;
    const pct = r.requests.scheduled ? (failed / r.requests.scheduled) * 100 : 0;
    if (t.load.max_failure_pct !== undefined && pct > t.load.max_failure_pct)
      fails.push(`failures ${pct.toFixed(2)}% > ${t.load.max_failure_pct}%`);
  }
  return fails;
}

/** Two quality runs side by side, for a pull request comment. */
export function compareMarkdown(base: QualityResult, cur: QualityResult): string {
  const pct = (v: number) => `${(v * 100).toFixed(1)}%`;
  const arrow = (d: number) => (d > 0.0005 ? " ▲" : d < -0.0005 ? " ▼" : "");
  const rows = Object.entries(cur.by_group).map(([g, c]) => {
    const b = base.by_group[g];
    return [
      g,
      b ? pct(b.recall) : "—",
      pct(c.recall) + (b ? arrow(c.recall - b.recall) : ""),
      b ? pct(b.precision) : "—",
      pct(c.precision) + (b ? arrow(c.precision - b.precision) : ""),
    ];
  });
  return `## Detection quality\n\n${table(
    ["Detector", "Recall before", "Recall now", "Precision before", "Precision now"],
    rows,
  )}`;
}
