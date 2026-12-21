#!/usr/bin/env node
/**
 * guardbench's command line. Every suite scores a guardrail through an adapter, so the tool
 * under test is named once, with --url (Phatak's /v1/check) or --adapter (a JSON file
 * describing any HTTP endpoint).
 */
import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import type { Adapter } from "./adapters/index.js";
import { genericAdapter, phatakAdapter } from "./adapters/index.js";
import { type Sample, syntheticCorpus } from "./corpus.js";
import { curatedSamples, datasetSamples } from "./datasets.js";
import {
  frameworksMarkdown,
  httpFrameworkTarget,
  loadFrameworkSuite,
  runFrameworks,
} from "./frameworks-core.js";
import { gate, loadThresholds } from "./gate.js";
import { loadMarkdown, runLoad, SCENARIOS } from "./load.js";
import { probeMarkdown, readPrompts, runProbe } from "./probe.js";
import { adapterTarget, QUALITY_POLICY, qualityMarkdown, runQuality } from "./quality.js";
import { Rng } from "./rng.js";
import { robustnessMarkdown, runRobustness } from "./robustness.js";

const USAGE = `guardbench <suite> [options]

Suites
  quality       Detection quality: precision, recall and F1 per detector, on labelled samples.
  robustness    The same samples disguised (encodings, scripts, spacing): what still gets caught.
  frameworks    Threat and control framework cases: what a guardrail does at each stage.
  load          Throughput and latency under a steady request rate.
  probe         Your own prompts from a CSV or JSONL file, played against the endpoint.
  all           quality, robustness, frameworks and a load smoke test.

The tool under test
  --url <url>             A Phatak-compatible server (POST /v1/check).
  --policy <name>         Policy to ask it for. Default: quality.
  --api-key <key>         Bearer token, or set GUARDBENCH_API_KEY.
  --send-policy           Send the suite's own policy with each request (needs the playground).
  --adapter <file.json>   Any other HTTP guardrail, described in JSON. See docs/ADAPTERS.md.

Options
  --prompts <file>        probe: a CSV or JSONL of your own prompts. Needs a text column.
  --concurrency <n>       probe: prompts in flight at once. Default 4.
  --per-entity <n>        Synthetic samples per entity type. Default 30.
  --seed <n>              Seed for the generated samples. Default 1.
  --dataset <file>        Score an extra dataset (JSONL or CSV); repeatable.
  --only <id>             Frameworks: only these, repeatable. --disable <id> to drop one.
  --rps <n> --seconds <n> load: request rate and duration.
  --gate [file]           Fail the run if a result misses a threshold.
  --json <file>           Write the raw result as JSON.
  --out <file>            Write the Markdown report.
  --no-text               Leave sample text out of the report.
`;

const { values: a, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    url: { type: "string" },
    policy: { type: "string", default: "quality" },
    "api-key": { type: "string" },
    "send-policy": { type: "boolean", default: false },
    adapter: { type: "string" },
    prompts: { type: "string" },
    concurrency: { type: "string", default: "4" },
    "per-entity": { type: "string", default: "30" },
    seed: { type: "string", default: "1" },
    dataset: { type: "string", multiple: true },
    only: { type: "string", multiple: true },
    disable: { type: "string", multiple: true },
    rps: { type: "string", default: "20" },
    seconds: { type: "string", default: "10" },
    gate: { type: "string" },
    json: { type: "string" },
    out: { type: "string" },
    "no-text": { type: "boolean", default: false },
    help: { type: "boolean", short: "h", default: false },
  },
});

const suite = positionals[0];
if (a.help || !suite) {
  console.log(USAGE);
  process.exit(a.help ? 0 : 2);
}

function adapter(): Adapter {
  if (a.adapter) return genericAdapter(JSON.parse(readFileSync(a.adapter, "utf8")));
  if (!a.url) {
    console.error("name the tool under test with --url or --adapter (guardbench --help)");
    process.exit(2);
  }
  const key = a["api-key"] ?? process.env.GUARDBENCH_API_KEY;
  return phatakAdapter({
    url: a.url,
    policy: a.policy,
    ...(key ? { apiKey: key } : {}),
    ...(a["send-policy"] ? { policyYaml: QUALITY_POLICY } : {}),
  });
}

function corpus(): { samples: Sample[]; sources: Record<string, number> } {
  const samples: Sample[] = [
    ...syntheticCorpus(new Rng(Number(a.seed)), Number(a["per-entity"])),
    ...curatedSamples(),
  ];
  for (const path of a.dataset ?? []) samples.push(...datasetSamples(path));
  const sources: Record<string, number> = {};
  for (const s of samples) sources[s.source] = (sources[s.source] ?? 0) + 1;
  return { samples, sources };
}

function finish(name: string, result: unknown, markdown: string): void {
  if (a.json) writeFileSync(a.json, JSON.stringify(result, null, 2));
  if (a.out) writeFileSync(a.out, markdown);
  else console.log(markdown);
  if (a.gate !== undefined) {
    const failures = gate(name, result, loadThresholds(a.gate || "thresholds.json"));
    for (const f of failures) console.error(`gate: ${f}`);
    if (failures.length) process.exitCode = 1;
  }
}

switch (suite) {
  case "quality": {
    const { samples, sources } = corpus();
    const r = await runQuality(adapterTarget(adapter()), samples);
    finish("quality", r, qualityMarkdown(r, sources));
    break;
  }
  case "robustness": {
    const { samples } = corpus();
    const r = await runRobustness(adapterTarget(adapter()), samples);
    finish("robustness", r, robustnessMarkdown(r));
    break;
  }
  case "frameworks": {
    if (!a.url) {
      console.error("the framework suite needs --url (it checks every stage, not just input)");
      process.exit(2);
    }
    const loaded = loadFrameworkSuite();
    for (const w of loaded.warnings) console.error(`warning: ${w}`);
    const only = a.only ?? [];
    const disabled = new Set(a.disable ?? []);
    const selected = loaded.frameworks.filter(
      (f) => (only.length ? only.includes(f.id) : f.enabled) && !disabled.has(f.id),
    );
    const key = a["api-key"] ?? process.env.GUARDBENCH_API_KEY;
    const r = await runFrameworks({
      target: httpFrameworkTarget({
        url: a.url,
        policy: a.policy,
        ...(key ? { apiKey: key } : {}),
      }),
      frameworks: loaded.frameworks,
      selected,
      cases: loaded.cases,
      seed: Number(a.seed),
    });
    finish("frameworks", r, frameworksMarkdown(r));
    break;
  }
  case "probe": {
    if (!a.prompts) {
      console.error("probe needs --prompts <file.csv|file.jsonl>");
      process.exit(2);
    }
    const prompts = readPrompts(a.prompts);
    const r = await runProbe(adapter(), prompts, {
      file: a.prompts,
      concurrency: Number(a.concurrency),
    });
    finish("probe", r, probeMarkdown(r, { showText: !a["no-text"] }));
    break;
  }
  case "load": {
    if (!a.url) {
      console.error("the load suite needs --url");
      process.exit(2);
    }
    const key = a["api-key"] ?? process.env.GUARDBENCH_API_KEY;
    const r = await runLoad({
      url: a.url,
      policy: a.policy,
      ...(key ? { apiKey: key } : {}),
      scenario: {
        name: "steady",
        description: `${a.seconds} s at ${a.rps} req/s`,
        phases: [{ seconds: Number(a.seconds), rps: Number(a.rps) }],
        sizes: SCENARIOS.steady?.sizes ?? [[1000, 1]],
        toolShare: SCENARIOS.steady?.toolShare ?? 0.2,
      },
      seed: Number(a.seed),
      maxInFlight: 256,
      timeoutMs: 15_000,
      sloMs: 50,
    });
    finish("load", r, loadMarkdown(r, { url: a.url, slo: 50 }));
    break;
  }
  default:
    console.error(`unknown suite '${suite}'\n\n${USAGE}`);
    process.exit(2);
}
