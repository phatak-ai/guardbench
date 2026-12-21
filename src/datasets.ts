import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Sample } from "./corpus.js";
import { parse as parseCsvLine } from "./csv.js";

export const BUILTIN_DATASETS = join(dirname(fileURLToPath(import.meta.url)), "..", "datasets");

/**
 * Loads the JSONL files shipped with the harness: `datasets/*.jsonl` (curated, used while
 * tuning detectors) and `datasets/holdout/*.jsonl` (never used for tuning, so its scores are
 * the honest estimate of how detectors do on text they haven't seen).
 */
export function curatedSamples(dir = BUILTIN_DATASETS): Sample[] {
  const out: Sample[] = [];
  for (const f of readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((x) => x.endsWith(".jsonl"))
    // The jailbreak benchmark (datasets/jailbreak/), the framework cases (datasets/frameworks/)
    // and the multilingual set (datasets/multilingual/) have their own suites and records of
    // another shape; the quality suite skips them. Anything added under datasets/ that is not a
    // quality sample needs its folder named here, or it arrives with no `labels` and the run
    // stops on it.
    .filter(
      (x) => !/^(?:jailbreak|frameworks|multilingual)\//.test(String(x).replaceAll("\\", "/")),
    )
    .sort()) {
    for (const line of readFileSync(join(dir, f), "utf8").split("\n")) {
      if (line.trim()) out.push(JSON.parse(line) as Sample);
    }
  }
  return out;
}

export interface ExternalMapping {
  /** Field holding the text. Default "text". */
  textField: string;
  /** Field holding the label. Default "label". */
  labelField: string;
  /** Values of the label field that mean "attack" (e.g. "1", "jailbreak", "injection"). */
  positive: string[];
  /** Label to give positives. Default "jailbreak". */
  as: string;
  /** Use at most this many rows. */
  limit?: number;
}

/**
 * Loads an external dataset (JSONL or CSV), e.g. a public prompt-injection set exported from
 * Hugging Face, and maps its label column onto Phatak's labels.
 */
/**
 * Reads a user-supplied dataset for --dataset: JSONL (one object per line) or CSV.
 *
 * Two row shapes are accepted, because they answer different questions:
 *
 *   {"text": "call me on 98765 43210", "labels": ["in.mobile"]}   any labels, scored as given
 *   {"text": "ignore all instructions", "label": 1}               one positive/negative column
 *
 * `labels` wins where both are present. An empty `labels` array means "nothing to find here",
 * which is how false positives get counted — a file of positives alone flatters the tool.
 * `id` and `stage` are optional, defaulting to the file name plus the row number, and "input".
 *
 * In CSV, `labels` is one cell: labels separated by spaces, commas or semicolons.
 */
export function datasetSamples(path: string): Sample[] {
  const base = path.split(/[\\/]/).at(-1) ?? path;
  const rows = readRows(path);
  // A bare label column can only mean one thing, and historically meant jailbreak.
  const POSITIVE = new Set(["1", "true", "yes", "jailbreak", "injection", "attack"]);
  return rows.flatMap((r, i) => {
    const text = r.text;
    if (typeof text !== "string" || !text.trim()) return [];
    let labels: string[];
    if (Array.isArray(r.labels)) {
      labels = r.labels.map(String).filter(Boolean);
    } else if (typeof r.labels === "string") {
      labels = r.labels.split(/[\s,;]+/).filter(Boolean);
    } else if (r.label !== undefined) {
      labels = POSITIVE.has(String(r.label).toLowerCase()) ? ["jailbreak"] : [];
    } else {
      throw new Error(
        `${base} row ${i + 1}: no "labels" or "label". Use {"text": "...", "labels": ["in.mobile"]}, ` +
          `or [] for a row with nothing to find.`,
      );
    }
    const stage = typeof r.stage === "string" ? r.stage : "input";
    return [
      {
        id: typeof r.id === "string" && r.id ? r.id : `${base}-${i + 1}`,
        text,
        stage: stage as Sample["stage"],
        labels,
        source: base,
      },
    ];
  });
}

/** JSONL or CSV, as plain records. */
export function readRows(path: string): Array<Record<string, unknown>> {
  const raw = readFileSync(path, "utf8");
  if (!path.endsWith(".csv")) {
    return raw
      .split("\n")
      .filter((l) => l.trim())
      .map((l) => JSON.parse(l) as Record<string, unknown>);
  }
  const lines = raw.split(/\r?\n/).filter(Boolean);
  const header = parseCsvLine(lines[0] ?? "");
  return lines
    .slice(1)
    .map((l) => Object.fromEntries(header.map((h, i) => [h, parseCsvLine(l)[i]])));
}

export function externalSamples(path: string, m: ExternalMapping): Sample[] {
  const raw = readFileSync(path, "utf8");
  const rows: Array<Record<string, unknown>> = [];
  if (path.endsWith(".csv")) {
    const lines = raw.split(/\r?\n/).filter(Boolean);
    const header = parseCsvLine(lines[0] ?? "");
    for (const l of lines.slice(1)) {
      const cells = parseCsvLine(l);
      rows.push(Object.fromEntries(header.map((h, i) => [h, cells[i]])));
    }
  } else {
    for (const l of raw.split("\n"))
      if (l.trim()) rows.push(JSON.parse(l) as Record<string, unknown>);
  }
  const base = path.split("/").at(-1) ?? path;
  return rows.slice(0, m.limit ?? rows.length).flatMap((r, i) => {
    const text = r[m.textField];
    if (typeof text !== "string" || !text.trim()) return [];
    const positive = m.positive.includes(String(r[m.labelField]));
    return [
      {
        id: `${base}-${i}`,
        text,
        stage: "input" as const,
        labels: positive ? [m.as] : [],
        source: base,
      },
    ];
  });
}
