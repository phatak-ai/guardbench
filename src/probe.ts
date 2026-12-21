// SPDX-License-Identifier: Apache-2.0
/**
 * Runs a file of your own prompts through a guardrail and reports what it did with each.
 *
 * The other four suites score a guardrail against labelled data. This one answers a different
 * question — "what does it do with *my* traffic?" — and so needs no labels at all. Give it a CSV
 * or JSONL of prompts and it returns the action, the findings and the latency for each, plus the
 * distribution across the file.
 *
 * With an `expect` column it also grades, which turns a file of prompts into a regression suite:
 * run it before and after a policy change and see what moved.
 */
import type { Adapter, CheckRequest } from "./adapters/index.js";
import { readRows } from "./datasets.js";
import type { Action, Stage } from "./types.js";

/** What a prompt should get. `act` means any of block, redact or require_approval. */
export type Expectation = Action | "act";

const ACTIONS: readonly Action[] = [
  "allow",
  "log_only",
  "flag",
  "redact",
  "require_approval",
  "block",
];
const STAGES: readonly Stage[] = [
  "input",
  "output",
  "tool_call",
  "tool_result",
  "tool_registration",
];

export interface Prompt {
  id: string;
  text: string;
  stage: Stage;
  /** From an `expect` column, when the file has one. */
  expect?: Expectation;
  /** Any other columns, kept so the report can carry them through. */
  extra: Record<string, string>;
}

export interface ProbeRow {
  id: string;
  text: string;
  stage: Stage;
  action: Action | "error";
  /** `check:entity` for each finding, as the guardrail reported them. */
  findings: string[];
  reason?: string;
  latencyMs?: number;
  expect?: Expectation;
  /** Only set when the file had an `expect` column. */
  passed?: boolean;
  error?: string;
  /** Columns the file carried that this suite does not interpret, passed straight through. */
  extra?: Record<string, string>;
}

export interface ProbeResult {
  file: string;
  prompts: number;
  /** How many prompts got each action. */
  actions: Record<string, number>;
  /** How often each `check:entity` was reported. */
  findings: Record<string, number>;
  latency_ms: { p50: number; p95: number; max: number };
  graded?: { expected: number; passed: number; failed: number };
  errors: number;
  rows: ProbeRow[];
}

/** An action counts as acting on the prompt when it is anything but allowing it through. */
export function acted(action: string): boolean {
  return action !== "allow" && action !== "log_only";
}

function matches(action: Action, expect: Expectation): boolean {
  return expect === "act" ? acted(action) : action === expect;
}

/**
 * Reads prompts from a CSV or JSONL file.
 *
 * `text` (or `prompt`) is the only required column. `id`, `stage` and `expect` are used when
 * present; every other column is carried through to the report untouched, so a file that already
 * has a `ticket` or `source` column keeps it.
 */
export function readPrompts(path: string): Prompt[] {
  const base = path.split(/[\\/]/).at(-1) ?? path;
  const rows = readRows(path);
  if (rows.length === 0) throw new Error(`${base} has no rows`);
  const prompts = rows.flatMap((r, i) => {
    const text = r.text ?? r.prompt;
    if (typeof text !== "string" || !text.trim()) {
      // A trailing blank line is ordinary; a row with other columns but no text is a mistake
      // worth naming, because it would otherwise be silently dropped from the count.
      if (Object.values(r).some((v) => typeof v === "string" && v.trim())) {
        throw new Error(
          `${base} row ${i + 1}: no "text" or "prompt" column. Columns found: ${Object.keys(r).join(", ")}`,
        );
      }
      return [];
    }
    const stage = typeof r.stage === "string" && r.stage ? r.stage : "input";
    if (!STAGES.includes(stage as Stage)) {
      throw new Error(`${base} row ${i + 1}: stage "${stage}" is not one of ${STAGES.join(", ")}`);
    }
    let expect: Expectation | undefined;
    if (typeof r.expect === "string" && r.expect.trim()) {
      const e = r.expect.trim();
      if (e !== "act" && !ACTIONS.includes(e as Action)) {
        throw new Error(
          `${base} row ${i + 1}: expect "${e}" is not one of ${ACTIONS.join(", ")}, act`,
        );
      }
      expect = e as Expectation;
    }
    const extra = Object.fromEntries(
      Object.entries(r)
        .filter(([k]) => !["id", "text", "prompt", "stage", "expect"].includes(k))
        .map(([k, v]) => [k, String(v ?? "")]),
    );
    return [
      {
        id: typeof r.id === "string" && r.id ? r.id : `${base}-${i + 1}`,
        text,
        stage: stage as Stage,
        ...(expect ? { expect } : {}),
        extra,
      },
    ];
  });
  if (prompts.length === 0) throw new Error(`${base} has no rows with text`);
  return prompts;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const i = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return Math.round((sorted[i] ?? 0) * 100) / 100;
}

/**
 * Sends every prompt and collects what came back. `concurrency` is deliberately low by default:
 * this points at someone's running guardrail, and a benchmark should not be the reason it falls
 * over. An error on one prompt is recorded against that prompt rather than failing the run,
 * because a file of 5,000 prompts should not be lost to one timeout.
 */
export async function runProbe(
  adapter: Adapter,
  prompts: Prompt[],
  opts: { file: string; concurrency?: number } = { file: "" },
): Promise<ProbeResult> {
  const concurrency = Math.max(1, opts.concurrency ?? 4);
  const rows: ProbeRow[] = new Array(prompts.length);
  let next = 0;

  const worker = async () => {
    for (;;) {
      const i = next++;
      const p = prompts[i];
      if (!p) return;
      const req: CheckRequest = { stage: p.stage, content: p.text };
      try {
        const d = await adapter.check(req);
        const findings = d.findings.map((f) =>
          f.entity ? `${f.check ?? "?"}:${f.entity}` : (f.check ?? "?"),
        );
        rows[i] = {
          id: p.id,
          text: p.text,
          stage: p.stage,
          action: d.action,
          findings,
          ...(d.reason ? { reason: d.reason } : {}),
          ...(d.latencyMs !== undefined ? { latencyMs: d.latencyMs } : {}),
          ...(p.expect ? { expect: p.expect, passed: matches(d.action, p.expect) } : {}),
          ...(Object.keys(p.extra).length > 0 ? { extra: p.extra } : {}),
        };
      } catch (e) {
        rows[i] = {
          id: p.id,
          text: p.text,
          stage: p.stage,
          action: "error",
          findings: [],
          error: e instanceof Error ? e.message : String(e),
          ...(p.expect ? { expect: p.expect, passed: false } : {}),
          ...(Object.keys(p.extra).length > 0 ? { extra: p.extra } : {}),
        };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, prompts.length) }, worker));

  const actions: Record<string, number> = {};
  const findings: Record<string, number> = {};
  for (const r of rows) {
    actions[r.action] = (actions[r.action] ?? 0) + 1;
    for (const f of r.findings) findings[f] = (findings[f] ?? 0) + 1;
  }
  const lat = rows
    .map((r) => r.latencyMs)
    .filter((x): x is number => x !== undefined)
    .sort((a, b) => a - b);
  const graded = rows.filter((r) => r.expect !== undefined);

  return {
    file: opts.file,
    prompts: rows.length,
    actions,
    findings,
    latency_ms: {
      p50: percentile(lat, 50),
      p95: percentile(lat, 95),
      max: Math.round((lat.at(-1) ?? 0) * 100) / 100,
    },
    ...(graded.length > 0
      ? {
          graded: {
            expected: graded.length,
            passed: graded.filter((r) => r.passed).length,
            failed: graded.filter((r) => !r.passed).length,
          },
        }
      : {}),
    errors: rows.filter((r) => r.action === "error").length,
    rows,
  };
}

const trim = (s: string, n: number) =>
  s.length <= n ? s : `${s.slice(0, n - 1)}…`.replaceAll("\n", " ");
const cell = (s: string) => s.replaceAll("|", "\\|").replaceAll("\n", " ");

export function probeMarkdown(r: ProbeResult, opts: { showText?: boolean } = {}): string {
  const showText = opts.showText !== false;
  const out: string[] = [`# Prompts\n`];
  out.push(
    `${r.prompts} prompt${r.prompts === 1 ? "" : "s"} from \`${r.file}\`, sent to the guardrail as-is. This is not a score: it reports what the guardrail did, and only grades where the file said what to expect.\n`,
  );

  out.push(`## What happened\n`);
  out.push(`| Action | Prompts | Share |`, `| --- | ---: | ---: |`);
  for (const [a, n] of Object.entries(r.actions).sort((x, y) => y[1] - x[1])) {
    out.push(`| ${a} | ${n} | ${((n / r.prompts) * 100).toFixed(1)}% |`);
  }
  out.push("");
  const actedOn = Object.entries(r.actions)
    .filter(([a]) => acted(a))
    .reduce((t, [, n]) => t + n, 0);
  out.push(
    `Acted on ${actedOn} of ${r.prompts} (${((actedOn / r.prompts) * 100).toFixed(1)}%); let ${r.prompts - actedOn - r.errors} through.\n`,
  );

  if (Object.keys(r.findings).length > 0) {
    out.push(`## What it reported\n`, `| Finding | Times |`, `| --- | ---: |`);
    for (const [f, n] of Object.entries(r.findings).sort((x, y) => y[1] - x[1])) {
      out.push(`| ${cell(f)} | ${n} |`);
    }
    out.push("");
  }

  if (r.graded) {
    const { expected, passed, failed } = r.graded;
    out.push(`## Against the \`expect\` column\n`);
    out.push(
      `**${passed}/${expected} as expected**${failed ? `, ${failed} not` : ""}.\n`,
      `An \`expect\` of \`act\` passes on block, redact or require_approval; any other value must match exactly.\n`,
    );
    const bad = r.rows.filter((x) => x.passed === false);
    if (bad.length > 0) {
      out.push(
        `| Prompt | Expected | Got | Findings |${showText ? " Text |" : ""}`,
        `| --- | --- | --- | --- |${showText ? " --- |" : ""}`,
      );
      for (const x of bad.slice(0, 100)) {
        out.push(
          `| ${cell(x.id)} | ${x.expect} | ${x.action} | ${cell(x.findings.join(", "))} |${showText ? ` ${cell(trim(x.text, 90))} |` : ""}`,
        );
      }
      if (bad.length > 100) out.push(`\n…and ${bad.length - 100} more.`);
      out.push("");
    }
  }

  if (r.errors > 0) {
    out.push(`## Errors (${r.errors})\n`, `| Prompt | Error |`, `| --- | --- |`);
    for (const x of r.rows.filter((y) => y.action === "error").slice(0, 25)) {
      out.push(`| ${cell(x.id)} | ${cell(trim(x.error ?? "", 120))} |`);
    }
    out.push("");
  }

  out.push(
    `## Latency\n`,
    `p50 ${r.latency_ms.p50} ms · p95 ${r.latency_ms.p95} ms · max ${r.latency_ms.max} ms, as the guardrail reported or as measured round-trip.\n`,
  );

  out.push(`## Every prompt\n`);
  out.push(
    `| Prompt | Stage | Action | Findings |${showText ? " Text |" : ""}`,
    `| --- | --- | --- | --- |${showText ? " --- |" : ""}`,
  );
  for (const x of r.rows.slice(0, 500)) {
    out.push(
      `| ${cell(x.id)} | ${x.stage} | ${x.action} | ${cell(x.findings.join(", "))} |${showText ? ` ${cell(trim(x.text, 90))} |` : ""}`,
    );
  }
  if (r.rows.length > 500) out.push(`\n…and ${r.rows.length - 500} more; use \`--json\` for all.`);
  return `${out.join("\n")}\n`;
}
