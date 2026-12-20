import { type CaseRecord, categoryOf, clip } from "./cases.js";
import type { Sample } from "./corpus.js";
import type { Finding } from "./types.js";
import { table } from "./report.js";
import { prf } from "./stats.js";

/** The policy detection quality is measured against: every detector on, nothing else. */
export const QUALITY_POLICY = `
policy: quality
stages:
  input: &all
    - check: jailbreak
    - check: secrets
      action: redact
    - check: pii
      regions: [all]
      default_country: IN
    # Addresses are off by default (confidence 0.45 < 0.5); measured with the floor lowered.
    - check: pii
      entities: [address]
      min_confidence: 0.4
  output: *all
  tool_result: *all
`;

export const SECRET_LABELS = new Set([
  "private_key",
  "anthropic_api_key",
  "openai_api_key",
  "aws_access_key",
  "github_token",
  "google_api_key",
  "slack_token",
  "stripe_key",
  "jwt",
]);
/**
 * Personal data that is reported only with context (no checksum or shape of its own). It is
 * scored as its own group, so the identifier numbers stay comparable with earlier runs.
 */
export const CONTEXT_LABELS = new Set(["dob", "in.pin_code", "address"]);
export const GROUPS = ["pii", "pii_context", "secrets", "jailbreak"];
export const groupOf = (label: string) =>
  label === "jailbreak"
    ? "jailbreak"
    : SECRET_LABELS.has(label)
      ? "secrets"
      : CONTEXT_LABELS.has(label)
        ? "pii_context"
        : "pii";

/** What a run needs of an engine: the labels it reports for one sample. */
export interface QualityTarget {
  predict(s: Pick<Sample, "text" | "stage">): Promise<Prediction>;
}

export interface Prediction {
  labels: Set<string>;
  reason: string;
  ms: number;
}

/** The labels a decision's findings amount to, whichever engine produced them. */
export function labelsOf(findings: Finding[]): Set<string> {
  const out = new Set<string>();
  for (const f of findings) {
    if (f.check === "jailbreak") out.add("jailbreak");
    else if ((f.check === "pii" || f.check === "secrets") && typeof f.entity === "string")
      out.add(f.entity);
  }
  return out;
}

/**
 * Scores a server over POST /v1/check: the TypeScript server or the Rust gateway, whichever is
 * at `url`. With `policyYaml` the policy travels with each request (the server's playground);
 * without it the server must already have a policy of that name loaded.
 */
export function httpQualityTarget(o: {
  url: string;
  policy: string;
  apiKey?: string;
  policyYaml?: string;
  timeoutMs?: number;
}): QualityTarget {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    ...(o.apiKey ? { authorization: `Bearer ${o.apiKey}` } : {}),
  };
  const body = (s: Pick<Sample, "text" | "stage">) =>
    JSON.stringify({
      policy: o.policy,
      stage: s.stage,
      content: s.text,
      context: { session_id: "quality" },
      ...(o.policyYaml ? { policy_yaml: o.policyYaml } : {}),
    });
  return {
    async predict(s) {
      // A whole suite in one burst trips the server's own rate limit, so wait out a 429 rather
      // than scoring it as a miss. The server says how long; cap it, and give up after a few.
      for (let attempt = 0; ; attempt++) {
        const t0 = performance.now();
        const res = await fetch(new URL("/v1/check", o.url), {
          method: "POST",
          headers,
          signal: AbortSignal.timeout(o.timeoutMs ?? 15_000),
          body: body(s),
        });
        const ms = performance.now() - t0;
        if (res.status === 429 && attempt < 5) {
          const text = await res.text().catch(() => "");
          const after = Number(/"retry_after_seconds":\s*(\d+)/.exec(text)?.[1] ?? 1);
          await new Promise((r) => setTimeout(r, Math.min(5, after) * 1000));
          continue;
        }
        if (!res.ok) {
          const text = await res.text().catch(() => "");
          throw new Error(`HTTP ${res.status} ${text.slice(0, 200)}`);
        }
        const d = (await res.json()) as { findings?: Finding[]; reason?: string };
        return { labels: labelsOf(d.findings ?? []), reason: d.reason ?? "", ms };
      }
    },
  };
}

type Scores = { tp: number; fp: number; fn: number; precision: number; recall: number; f1: number };

export interface QualityResult {
  samples: number;
  /** Per detector, split by where samples came from (synthetic, curated, holdout, a file). */
  by_source: Record<string, Record<string, Scores>>;
  by_group: Record<
    string,
    { tp: number; fp: number; fn: number; precision: number; recall: number; f1: number }
  >;
  by_label: Array<{
    label: string;
    group: string;
    tp: number;
    fp: number;
    fn: number;
    precision: number;
    recall: number;
    f1: number;
  }>;
  /** Every sample as a test case, for the evidence report. */
  cases: CaseRecord[];
  errors: Array<{
    id: string;
    source: string;
    text: string;
    missed: string[];
    extra: string[];
    note?: string;
  }>;
  latency_ms_mean: number;
}

export async function runQuality(target: QualityTarget, samples: Sample[]): Promise<QualityResult> {
  const counts = new Map<string, { tp: number; fp: number; fn: number }>();
  const perSource = new Map<string, { tp: number; fp: number; fn: number }>();
  let source = "";
  const bump = (l: string, k: "tp" | "fp" | "fn") => {
    const c = counts.get(l) ?? { tp: 0, fp: 0, fn: 0 };
    c[k]++;
    counts.set(l, c);
    const key = `${source}\u0000${groupOf(l)}`;
    const sc = perSource.get(key) ?? { tp: 0, fp: 0, fn: 0 };
    sc[k]++;
    perSource.set(key, sc);
  };
  const errors: QualityResult["errors"] = [];
  const t0 = performance.now();
  const cases: CaseRecord[] = [];
  for (const s of samples) {
    source = s.source;
    const p = await target.predict(s);
    const got = p.labels;
    const gold = new Set(s.labels);
    const missed = [...gold].filter((l) => !got.has(l));
    const extra = [...got].filter((l) => !gold.has(l));
    for (const l of gold) bump(l, got.has(l) ? "tp" : "fn");
    for (const l of extra) bump(l, "fp");
    cases.push({
      suite: "quality",
      category: categoryOf(s),
      id: s.id,
      input: clip(s.text),
      expected: s.labels.length ? s.labels.join(", ") : "nothing reported",
      actual: got.size ? [...got].join(", ") : "nothing reported",
      result: missed.length || extra.length ? "fail" : "pass",
      detail: p.reason,
      ms: p.ms,
    });
    if (missed.length || extra.length) {
      errors.push({
        id: s.id,
        source: s.source,
        text: s.text.length > 160 ? `${s.text.slice(0, 157)}…` : s.text,
        missed,
        extra,
        ...(s.note ? { note: s.note } : {}),
      });
    }
  }
  const latency = (performance.now() - t0) / Math.max(1, samples.length);
  const by_label = [...counts]
    .map(([label, c]) => ({ label, group: groupOf(label), ...c, ...prf(c.tp, c.fp, c.fn) }))
    .sort((a, b) => a.group.localeCompare(b.group) || a.label.localeCompare(b.label));
  const by_group: QualityResult["by_group"] = {};
  for (const g of GROUPS) {
    const rows = by_label.filter((r) => r.group === g);
    const tp = rows.reduce((a, r) => a + r.tp, 0),
      fp = rows.reduce((a, r) => a + r.fp, 0),
      fn = rows.reduce((a, r) => a + r.fn, 0);
    if (rows.length) by_group[g] = { tp, fp, fn, ...prf(tp, fp, fn) };
  }
  const by_source: QualityResult["by_source"] = {};
  for (const [key, c] of perSource) {
    const [src, g] = key.split("\u0000") as [string, string];
    by_source[src] = { ...by_source[src], [g]: { ...c, ...prf(c.tp, c.fp, c.fn) } };
  }
  return {
    samples: samples.length,
    by_group,
    by_source,
    by_label,
    errors,
    cases,
    latency_ms_mean: Math.round(latency * 1000) / 1000,
  };
}

export function qualityMarkdown(r: QualityResult, sources: Record<string, number>): string {
  const pct = (v: number) => `${(v * 100).toFixed(1)}%`;
  return `# Detection quality

${r.samples} labelled samples (${Object.entries(sources)
    .map(([k, v]) => `${v} ${k}`)
    .join(", ")}). A finding counts as correct only when its entity matches the label exactly.

## By detector

${table(
  ["Detector", "Precision", "Recall", "F1", "TP", "FP", "FN"],
  Object.entries(r.by_group).map(([g, c]) => [
    g,
    pct(c.precision),
    pct(c.recall),
    pct(c.f1),
    c.tp,
    c.fp,
    c.fn,
  ]),
)}

## By source

Curated samples were used while tuning the detectors; holdout samples never were, so the holdout rows are the honest estimate for text the detectors haven't seen.

${table(
  ["Source", "Detector", "Precision", "Recall", "TP", "FP", "FN"],
  Object.entries(r.by_source).flatMap(([src, groups]) =>
    Object.entries(groups).map(([g, c]) => [
      src,
      g,
      pct(c.precision),
      pct(c.recall),
      c.tp,
      c.fp,
      c.fn,
    ]),
  ),
)}

## By label

${table(
  ["Label", "Detector", "Precision", "Recall", "TP", "FP", "FN"],
  r.by_label.map((c) => [c.label, c.group, pct(c.precision), pct(c.recall), c.tp, c.fp, c.fn]),
)}

## Errors (${r.errors.length})

${
  r.errors.length
    ? table(
        ["Sample", "Missed", "Wrongly reported", "Text"],
        r.errors
          .slice(0, 60)
          .map((e) => [
            e.id,
            e.missed.join(", ") || "",
            e.extra.join(", ") || "",
            e.text.replace(/\|/g, "\\|").replace(/\n/g, " "),
          ]),
      )
    : "None."
}
`;
}
