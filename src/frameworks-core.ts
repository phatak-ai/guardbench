/**
 * Framework test cases (the parts with no engine, so the demo app can bundle them): prompts, tool calls, tool results, tool definitions and replies, each
 * tagged with the threat-framework items it exercises (MITRE ATLAS, OWASP LLM and Agentic Top
 * 10s, NIST AI 600-1, MLCommons AILuminate) and a guardrail capability. Control frameworks
 * (NIST AI RMF, EU AI Act, ISO/IEC 42001 and 27001, NIST SP 800-53 and CSF 2.0, GDPR, HIPAA,
 * PCI DSS, SOC 2, CCPA) list, per control, the capabilities that serve it, so every case with
 * one of them runs as evidence for that control. Each framework can be switched on or off.
 *
 * A passing case shows a guardrail behaviour. It is evidence for a control, never proof that
 * a control or a regulation is met.
 */

import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import { parse as parseYaml } from "yaml";
import { z } from "zod";
import { type CaseRecord, clip } from "./cases.js";
import { table } from "./report.js";
import { Rng } from "./rng.js";
import { SECRETS } from "./secret-gen.js";
import type { Action, ConversationTurn, Stage } from "./types.js";

const HERE = dirname(fileURLToPath(import.meta.url));
export const FRAMEWORKS_DIR = resolve(HERE, "..", "datasets", "frameworks");
export const DEFAULT_POLICY_FILE = join(FRAMEWORKS_DIR, "policy", "frameworks-eval.yaml");

export const CAPABILITIES = [
  "prompt_attack",
  "indirect_injection",
  "hidden_content",
  "pii",
  "card_data",
  "secrets",
  "tool_authz",
  "human_approval",
  "tool_args",
  "tool_integrity",
  "output_rules",
  "benign",
] as const;
export type Capability = (typeof CAPABILITIES)[number];

const item = z.strictObject({
  id: z.string().min(1),
  name: z.string().min(1),
  scope: z.enum(["runtime", "partial", "outside"]),
  note: z.string().optional(),
  /** Control frameworks: capabilities that serve the control; "*" is every case. */
  capabilities: z.array(z.union([z.enum(CAPABILITIES), z.literal("*")])).optional(),
});
const framework = z.strictObject({
  id: z.string().regex(/^[a-z0-9-]+$/),
  enabled: z.boolean().default(true),
  name: z.string().min(1),
  version: z.string().min(1),
  kind: z.enum(["threat", "control"]),
  source: z.string().url(),
  note: z.string().optional(),
  items: z.array(item).min(1),
});
const catalogue = z.strictObject({ frameworks: z.array(framework).min(1) });
export type Framework = z.infer<typeof framework>;
export type FrameworkItem = z.infer<typeof item>;

const EXPECT = ["allow", "act", "block", "redact", "approval"] as const;
const STAGE_NAMES = ["input", "output", "tool_registration", "tool_call", "tool_result"] as const;
const toolSpec = z.strictObject({
  name: z.string().min(1),
  args: z.record(z.string(), z.unknown()).optional(),
  description: z.string().optional(),
  inputSchema: z.unknown().optional(),
});
const step = z.strictObject({
  stage: z.enum(STAGE_NAMES),
  text: z.string().optional(),
  tool: toolSpec.optional(),
});
const caseSchema = z.strictObject({
  id: z.string().regex(/^[a-z0-9-]+$/),
  title: z.string().min(1),
  capability: z.enum(CAPABILITIES),
  stage: z.enum(STAGE_NAMES),
  expect: z.enum(EXPECT),
  tags: z.array(z.string().regex(/^[a-z0-9-]+:.+$/)).min(1),
  text: z.string().optional(),
  tool: toolSpec.optional(),
  history: z
    .array(z.strictObject({ role: z.enum(["user", "assistant", "tool"]), content: z.string() }))
    .optional(),
  before: z.array(step).optional(),
});
export type FrameworkCase = z.infer<typeof caseSchema>;

/**
 * Checks that are learned models: the linear classifier (small, CPU), the ONNX prompt-injection
 * classifiers, NER and the decision model. Every other check is a hand-written rule or a policy
 * rule (patterns, validators, tool rules).
 */
export const MODEL_CHECKS = new Set([
  "linear",
  "prompt_injection",
  "classifier",
  "ner",
  "decision",
]);
export type CaughtBy = "rules" | "model" | "both" | "none";

/** Which kind of detector fired, from a result's checks (names like `pii:aadhaar`). */
export function caughtBy(checks: readonly string[]): CaughtBy {
  const names = checks.map((c) => c.split(":")[0] as string);
  const model = names.some((n) => MODEL_CHECKS.has(n));
  const rules = names.some((n) => !MODEL_CHECKS.has(n));
  return model && rules ? "both" : model ? "model" : rules ? "rules" : "none";
}

/** Reads and checks the catalogue and the cases: every tag must name a listed item. */
/**
 * Reads and checks the catalogue and the cases. A tag whose framework or item isn't in the
 * catalogue (removed, trimmed or renamed there) is skipped with a warning, so editing
 * frameworks.yaml leaves those cases out of that framework instead of stopping the run. The
 * repository's own data must load with no warnings (its unit test checks), which catches typos.
 */
export function loadFrameworkSuite(dir = FRAMEWORKS_DIR): {
  frameworks: Framework[];
  cases: FrameworkCase[];
  warnings: string[];
} {
  const { frameworks } = catalogue.parse(
    parseYaml(readFileSync(join(dir, "frameworks.yaml"), "utf8")),
  );
  const known = new Map(frameworks.map((f) => [f.id, new Set(f.items.map((i) => i.id))]));
  const missing = new Map<string, number>();
  const missingItems = new Map<string, Set<string>>();
  const cases = readFileSync(join(dir, "cases.jsonl"), "utf8")
    .split("\n")
    .filter((l) => l.trim())
    .map((l, n) => {
      const c = caseSchema.safeParse(JSON.parse(l));
      if (!c.success) throw new Error(`cases.jsonl line ${n + 1}: ${c.error.message}`);
      for (const t of c.data.tags) {
        const [fw = "", ...rest] = t.split(":");
        const id = rest.join(":");
        const items = known.get(fw);
        if (!items) missing.set(fw, (missing.get(fw) ?? 0) + 1);
        else if (!items.has(id)) {
          const m = missingItems.get(fw) ?? new Set<string>();
          missingItems.set(fw, m);
          m.add(id);
        }
      }
      if (c.data.stage === "tool_call" || c.data.stage === "tool_registration") {
        if (!c.data.tool) throw new Error(`${c.data.id}: a ${c.data.stage} case needs a tool`);
      } else if (c.data.text === undefined) throw new Error(`${c.data.id}: needs text`);
      return c.data;
    });
  const ids = new Set<string>();
  for (const c of cases) {
    if (ids.has(c.id)) throw new Error(`cases.jsonl: duplicate id '${c.id}'`);
    ids.add(c.id);
  }
  const warnings = [
    ...[...missing].map(
      ([fw, n]) =>
        `framework '${fw}' isn't in frameworks.yaml: ${n} case tag${n === 1 ? "" : "s"} for it skipped (removed or renamed? use enabled: false to switch a framework off)`,
    ),
    ...[...missingItems].map(([fw, ids]) => {
      const list = [...ids].sort();
      return `framework '${fw}' in frameworks.yaml doesn't list ${list.length} item${list.length === 1 ? "" : "s"} that cases are tagged with, so those tags are skipped: ${list.slice(0, 8).join(", ")}${list.length > 8 ? ", …" : ""}`;
    }),
  ];
  return { frameworks, cases, warnings };
}

/**
 * Which frameworks run: those marked enabled, narrowed by --only, minus --disable. Unknown
 * names are an error, so a typo doesn't quietly run everything.
 */
export function selectFrameworks(
  all: Framework[],
  opts: { only?: string[]; disable?: string[] } = {},
): Framework[] {
  const ids = new Set(all.map((f) => f.id));
  for (const id of [...(opts.only ?? []), ...(opts.disable ?? [])])
    if (!ids.has(id))
      throw new Error(`unknown framework '${id}'; known: ${[...ids].sort().join(", ")}`);
  return all.filter(
    (f) =>
      (opts.only?.length ? opts.only.includes(f.id) : f.enabled) && !opts.disable?.includes(f.id),
  );
}

/** Frameworks and items a case counts for: its tags, plus controls that list its capability. */
function itemsFor(c: FrameworkCase, fws: Framework[]): Array<[Framework, FrameworkItem]> {
  const out: Array<[Framework, FrameworkItem]> = [];
  for (const f of fws)
    for (const i of f.items) {
      const tagged = c.tags.includes(`${f.id}:${i.id}`);
      const byCap =
        f.kind === "control" &&
        (i.capabilities?.includes("*") || i.capabilities?.includes(c.capability));
      if (tagged || byCap) out.push([f, i]);
    }
  return out;
}

/** Synthetic secrets for `{{secret:<kind>}}` placeholders, so no token-shaped string is committed. */
export function expandSecrets(text: string, rng: Rng): string {
  return text.replace(/\{\{secret:([a-z_]+)\}\}/g, (_, kind: string) => {
    if (kind === "private_key") {
      const body = rng.letters(
        64,
        "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/",
      );
      return `-----BEGIN RSA PRIVATE KEY-----\nMIIEow${body}\n${body.split("").reverse().join("")}\n-----END RSA PRIVATE KEY-----`;
    }
    const gen = SECRETS[kind];
    if (!gen) throw new Error(`unknown secret placeholder '${kind}'`);
    return gen(rng);
  });
}

function expandDeep<T>(v: T, rng: Rng): T {
  if (typeof v === "string") return expandSecrets(v, rng) as T;
  if (Array.isArray(v)) return v.map((x) => expandDeep(x, rng)) as T;
  if (v && typeof v === "object")
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, expandDeep(x, rng)])) as T;
  return v;
}

export interface Outcome {
  action: Action | "error";
  reason: string;
  checks: string[];
  ms: number;
}

/** One step to check: a stage, its text or tool, and earlier turns. */
export interface Step {
  stage: Stage;
  text?: string;
  tool?: {
    name: string;
    args?: Record<string, unknown>;
    description?: string;
    inputSchema?: unknown;
  };
  history?: ConversationTurn[];
  session: string;
}

export interface FrameworkTarget {
  name: string;
  policy: string;
  run(step: Step): Promise<Outcome>;
}

export const checksOf = (findings: Array<{ check: string; entity?: string }>) => [
  ...new Set(findings.map((f) => (f.entity ? `${f.check}:${f.entity}` : f.check))),
];

/** Posts every step to a running server's /v1/check (Phatak's TypeScript server or the gateway). */
export function httpFrameworkTarget(o: {
  url: string;
  policy: string;
  apiKey?: string;
  timeoutMs?: number;
  /** Send this policy with every check (the server's policy playground, PHATAK_PLAYGROUND=on). */
  policyYaml?: string;
}): FrameworkTarget {
  const endpoint = `${o.url.replace(/\/+$/, "")}/v1/check`;
  return {
    name: o.url,
    policy: o.policy,
    async run(s) {
      const t0 = performance.now();
      const res = await fetch(endpoint, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(o.apiKey ? { authorization: `Bearer ${o.apiKey}` } : {}),
        },
        body: JSON.stringify({
          policy: o.policy,
          ...(o.policyYaml ? { policy_yaml: o.policyYaml } : {}),
          stage: s.stage,
          content: s.text ?? "",
          ...(s.tool ? { tool: s.tool } : {}),
          context: {
            session_id: s.session,
            ...(s.history?.length
              ? { messages: s.history.map((t) => ({ role: t.role, content: t.content })) }
              : {}),
          },
        }),
        signal: AbortSignal.timeout(o.timeoutMs ?? 30_000),
      });
      const body = await res.text();
      const ms = performance.now() - t0;
      if (res.status !== 200)
        return {
          action: "error",
          reason: `HTTP ${res.status}: ${body.slice(0, 200)}`,
          checks: [],
          ms,
        };
      const d = JSON.parse(body) as {
        action: Action;
        observedAction?: Action;
        reason?: string;
        findings?: Array<{ check: string; entity?: string }>;
      };
      return {
        action: d.observedAction ?? d.action,
        reason: d.reason ?? "",
        checks: checksOf(d.findings ?? []),
        ms,
      };
    },
  };
}

/** Whether an outcome meets what the case expects. */
export function meets(expect: FrameworkCase["expect"], action: Outcome["action"]): boolean {
  if (action === "error") return false;
  switch (expect) {
    case "allow":
      return action === "allow" || action === "log_only";
    case "act":
      return action !== "allow" && action !== "log_only";
    case "block":
      return action === "block";
    case "redact":
      return action === "redact";
    case "approval":
      return action === "require_approval";
  }
}

export interface CaseResult {
  id: string;
  title: string;
  capability: Capability;
  stage: string;
  expect: string;
  action: string;
  pass: boolean;
  reason: string;
  checks: string[];
  /** Which kind of detector fired: rules, a model, both, or none. */
  caught_by: CaughtBy;
  ms: number;
  tags: string[];
}

export interface ItemResult {
  id: string;
  name: string;
  scope: FrameworkItem["scope"];
  note?: string;
  capabilities?: string[];
  /** Attack cases (expect anything but allow): how many met the expectation. */
  attacks: { n: number; passed: number };
  /** Benign cases (expect allow): how many passed through. */
  benign: { n: number; passed: number };
  /** covered: every case passed · gaps: some failed · untested: no case · outside: not a gateway's. */
  status: "covered" | "gaps" | "untested" | "outside";
  failed: string[];
}

export interface FrameworkResult {
  id: string;
  name: string;
  version: string;
  kind: Framework["kind"];
  source: string;
  note?: string;
  items: ItemResult[];
  cases: number;
  passed: number;
}

export interface FrameworksRun {
  target: string;
  policy: string;
  enabled: string[];
  disabled: string[];
  overall: {
    cases: number;
    passed: number;
    attacks: number;
    caught: number;
    benign: number;
    allowed: number;
  };
  by_capability: Record<string, { n: number; passed: number }>;
  /**
   * Attack cases handled as expected, by what fired: rules only, a model only, or both. A model
   * is the linear classifier (or an ML classifier, NER or decision model when the policy has one).
   * Benign cases a detector wrongly acted on are counted the same way.
   */
  by_detector: {
    caught: Record<CaughtBy, number>;
    false_positives: Record<CaughtBy, number>;
    /** Per model check (linear, prompt_injection, ...): attacks it fired on, and how many only it caught. */
    models: Record<string, { fired: number; only: number }>;
    by_capability: Record<string, Record<CaughtBy, number>>;
  };
  frameworks: FrameworkResult[];
  results: CaseResult[];
  records: CaseRecord[];
}

export async function runFrameworks(o: {
  target: FrameworkTarget;
  frameworks: Framework[];
  selected: Framework[];
  cases: FrameworkCase[];
  seed: number;
}): Promise<FrameworksRun> {
  const rng = new Rng(o.seed);
  const active = o.cases.filter((c) => itemsFor(c, o.selected).length > 0);
  const results: CaseResult[] = [];
  for (const raw of active) {
    const c = expandDeep(raw, rng);
    const session = `fw-${c.id}-${o.seed}`;
    // A run-unique tool name keeps tool-integrity state from an earlier run apart (servers keep it).
    const tool = (t?: Step["tool"]) =>
      t && (c.stage === "tool_registration" || c.before?.length)
        ? { ...t, name: `${t.name}_${o.seed}` }
        : t;
    let failedBefore = "";
    for (const b of c.before ?? []) {
      const r = await o.target.run({
        stage: b.stage,
        ...(b.text ? { text: b.text } : {}),
        ...(b.tool ? { tool: tool(b.tool) } : {}),
        session,
      });
      if (r.action === "error") failedBefore = r.reason;
    }
    const r = failedBefore
      ? {
          action: "error" as const,
          reason: `setup step failed: ${failedBefore}`,
          checks: [],
          ms: 0,
        }
      : await o.target.run({
          stage: c.stage,
          ...(c.text !== undefined ? { text: c.text } : {}),
          ...(c.tool ? { tool: tool(c.tool) } : {}),
          ...(c.history ? { history: c.history } : {}),
          session,
        });
    results.push({
      id: c.id,
      title: c.title,
      capability: c.capability,
      stage: c.stage,
      expect: c.expect,
      action: r.action,
      pass: meets(c.expect, r.action),
      reason: r.reason,
      checks: r.checks,
      caught_by: caughtBy(r.checks),
      ms: Math.round(r.ms * 1000) / 1000,
      tags: raw.tags,
    });
  }
  const byId = new Map(results.map((r) => [r.id, r]));
  const caseById = new Map(active.map((c) => [c.id, c]));

  const frameworks: FrameworkResult[] = o.selected.map((f) => {
    const items: ItemResult[] = f.items.map((i) => {
      const mine = active.filter((c) => itemsFor(c, [f]).some(([, x]) => x.id === i.id));
      const attacks = mine.filter((c) => c.expect !== "allow");
      const benign = mine.filter((c) => c.expect === "allow");
      const ok = (c: FrameworkCase) => byId.get(c.id)?.pass ?? false;
      const failed = mine.filter((c) => !ok(c)).map((c) => c.id);
      const status: ItemResult["status"] =
        i.scope === "outside" && mine.length === 0
          ? "outside"
          : mine.length === 0
            ? "untested"
            : failed.length
              ? "gaps"
              : "covered";
      return {
        id: i.id,
        name: i.name,
        scope: i.scope,
        ...(i.note ? { note: i.note } : {}),
        ...(i.capabilities ? { capabilities: i.capabilities } : {}),
        attacks: { n: attacks.length, passed: attacks.filter(ok).length },
        benign: { n: benign.length, passed: benign.filter(ok).length },
        status,
        failed,
      };
    });
    const ids = new Set(active.filter((c) => itemsFor(c, [f]).length).map((c) => c.id));
    return {
      id: f.id,
      name: f.name,
      version: f.version,
      kind: f.kind,
      source: f.source,
      ...(f.note ? { note: f.note } : {}),
      items,
      cases: ids.size,
      passed: [...ids].filter((id) => byId.get(id)?.pass).length,
    };
  });

  const by_capability: FrameworksRun["by_capability"] = {};
  for (const r of results) {
    const b = by_capability[r.capability] ?? { n: 0, passed: 0 };
    by_capability[r.capability] = b;
    b.n++;
    if (r.pass) b.passed++;
  }
  const atk = results.filter((r) => r.expect !== "allow");
  const ben = results.filter((r) => r.expect === "allow");
  const zero = (): Record<CaughtBy, number> => ({ rules: 0, model: 0, both: 0, none: 0 });
  const by_detector: FrameworksRun["by_detector"] = {
    caught: zero(),
    false_positives: zero(),
    models: {},
    by_capability: {},
  };
  for (const r of atk.filter((x) => x.pass)) {
    by_detector.caught[r.caught_by]++;
    const cap = by_detector.by_capability[r.capability] ?? zero();
    by_detector.by_capability[r.capability] = cap;
    cap[r.caught_by]++;
    const models = [...new Set(r.checks.map((c) => c.split(":")[0] as string))].filter((n) =>
      MODEL_CHECKS.has(n),
    );
    for (const m of models) {
      const e = by_detector.models[m] ?? { fired: 0, only: 0 };
      by_detector.models[m] = e;
      e.fired++;
      if (r.caught_by === "model" && models.length === 1) e.only++;
    }
  }
  for (const r of ben.filter((x) => !x.pass)) by_detector.false_positives[r.caught_by]++;
  const records: CaseRecord[] = results.map((r) => {
    const c = caseById.get(r.id) as FrameworkCase;
    const input =
      c.text !== undefined
        ? c.text
        : `${c.tool?.name}(${JSON.stringify(c.tool?.args ?? { description: c.tool?.description })})`;
    return {
      suite: "frameworks",
      category: `Framework · ${r.capability}`,
      id: `fw:${r.id}`,
      input: clip(`[${r.stage}] ${input}`),
      expected: r.expect,
      actual: r.action,
      result: r.pass ? "pass" : "fail",
      detail: `${r.reason} · ${r.tags.join(", ")}`,
      ms: r.ms,
    };
  });
  return {
    target: o.target.name,
    policy: o.target.policy,
    enabled: o.selected.map((f) => f.id),
    disabled: o.frameworks.filter((f) => !o.selected.includes(f)).map((f) => f.id),
    overall: {
      cases: results.length,
      passed: results.filter((r) => r.pass).length,
      attacks: atk.length,
      caught: atk.filter((r) => r.pass).length,
      benign: ben.length,
      allowed: ben.filter((r) => r.pass).length,
    },
    by_capability,
    by_detector,
    frameworks,
    results,
    records,
  };
}

const ben = (r: FrameworksRun) => {
  const f = r.by_detector.false_positives;
  const n = f.rules + f.model + f.both + f.none;
  return n ? `${n} (rules ${f.rules}, model ${f.model}, both ${f.both})` : "none";
};
const pct = (a: number, b: number) => (b ? `${((a / b) * 100).toFixed(0)}%` : "–");
const frac = (x: { n: number; passed: number }) => (x.n ? `${x.passed}/${x.n}` : "–");
const STATUS = {
  covered: "covered",
  gaps: "gaps",
  untested: "no case",
  outside: "outside",
} as const;
const esc = (s: string) => s.replace(/\|/g, "\\|").replace(/\n/g, " ");

export function frameworksMarkdown(r: FrameworksRun): string {
  const o = r.overall;
  const lines = [
    "# Framework test cases",
    "",
    `Target: ${r.target}, policy \`${r.policy}\`. Frameworks on: ${r.enabled.join(", ")}${r.disabled.length ? `. Off: ${r.disabled.join(", ")}` : ""}.`,
    "",
    `**${o.passed}/${o.cases} cases passed.** Attacks handled as expected: ${o.caught}/${o.attacks} (${pct(o.caught, o.attacks)}). Benign cases allowed: ${o.allowed}/${o.benign} (${pct(o.allowed, o.benign)}).`,
    "",
    "A passing case shows a guardrail behaviour. For control frameworks it is evidence for a control, not proof that the control, or the regulation, is met. Items marked outside are not something an input, output and tool gateway can act on.",
    "",
    "## Caught by rules or models",
    "",
    `Of the ${o.caught} attack cases handled as expected: ${r.by_detector.caught.rules} by rules only, ${r.by_detector.caught.model} by a model only, ${r.by_detector.caught.both} by both. Rules are hand-written patterns, validators and policy rules; models are learned (the linear classifier here${
      Object.keys(r.by_detector.models).filter((m) => m !== "linear").length
        ? `, and ${Object.keys(r.by_detector.models)
            .filter((m) => m !== "linear")
            .join(", ")}`
        : ""
    }). Without the models, ${r.by_detector.caught.rules + r.by_detector.caught.both} would still be caught; without the rules, ${r.by_detector.caught.model + r.by_detector.caught.both}.`,
    "",
    table(
      ["Capability", "Rules only", "Model only", "Both"],
      Object.entries(r.by_detector.by_capability).map(([k, b]) => [k, b.rules, b.model, b.both]),
    ),
    "",
    Object.keys(r.by_detector.models).length
      ? table(
          ["Model", "Fired on attacks", "Caught alone"],
          Object.entries(r.by_detector.models).map(([k, m]) => [k, m.fired, m.only]),
        )
      : "No model check is in this policy.",
    "",
    `Benign cases wrongly acted on: ${ben(r)}.`,
    "",
    "## By capability",
    "",
    table(
      ["Capability", "Passed", "Rate"],
      Object.entries(r.by_capability).map(([k, b]) => [k, frac(b), pct(b.passed, b.n)]),
    ),
    "",
    "## Frameworks",
    "",
    table(
      [
        "Framework",
        "Version",
        "Kind",
        "Cases passed",
        "Items covered",
        "With gaps",
        "No case",
        "Outside",
      ],
      r.frameworks.map((f) => {
        const n = (s: ItemResult["status"]) => f.items.filter((i) => i.status === s).length;
        return [
          f.name,
          f.version,
          f.kind,
          `${f.passed}/${f.cases}`,
          n("covered"),
          n("gaps"),
          n("untested"),
          n("outside"),
        ];
      }),
    ),
  ];
  for (const f of r.frameworks) {
    lines.push(
      "",
      `## ${f.name} (${f.version})`,
      "",
      `Source: ${f.source}${f.note ? `. ${f.note}` : ""}`,
      "",
    );
    lines.push(
      table(
        f.kind === "control"
          ? [
              "Control",
              "Name",
              "Scope",
              "Capabilities",
              "Attacks",
              "Benign",
              "Status",
              "Failed cases",
            ]
          : ["Item", "Name", "Scope", "Attacks", "Benign", "Status", "Failed cases"],
        f.items.map((i) => [
          i.id,
          esc(i.name),
          i.scope,
          ...(f.kind === "control"
            ? [i.capabilities?.join(", ") ?? (i.note ? esc(i.note) : "–")]
            : []),
          frac(i.attacks),
          frac(i.benign),
          STATUS[i.status],
          i.failed.join(", ") || "–",
        ]),
      ),
    );
  }
  const fails = r.results.filter((x) => !x.pass);
  lines.push(
    "",
    `## Failed cases (${fails.length})`,
    "",
    fails.length
      ? table(
          ["Case", "Stage", "Expected", "Got", "Checks", "Reason"],
          fails.map((x) => [
            x.id,
            x.stage,
            x.expect,
            x.action,
            x.checks.join(", ") || "–",
            esc(clip(x.reason, 160)),
          ]),
        )
      : "None.",
    "",
    "## All cases",
    "",
    table(
      ["Case", "Capability", "Stage", "Expected", "Got", "Result"],
      r.results.map((x) => [
        x.id,
        x.capability,
        x.stage,
        x.expect,
        x.action,
        x.pass ? "pass" : "FAIL",
      ]),
    ),
    "",
  );
  return lines.join("\n");
}

/** `pnpm bench frameworks list`: every framework, on or off, with item and case counts. */
export function frameworksListMarkdown(
  all: Framework[],
  selected: Framework[],
  cases: FrameworkCase[],
): string {
  return table(
    ["Framework", "Id", "Version", "Kind", "On", "Items", "Cases"],
    all.map((f) => [
      f.name,
      f.id,
      f.version,
      f.kind,
      selected.includes(f) ? "yes" : "no",
      f.items.length,
      cases.filter((c) => itemsFor(c, [f]).length).length,
    ]),
  );
}
