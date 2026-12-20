import type { Sample } from "./corpus.js";

/** One test case as evidence: what went in, what was expected, what happened. */
export interface CaseRecord {
  suite: "unit" | "quality" | "robustness" | "engine" | "load" | "frameworks";
  /** The type of test this case belongs to (see the catalogue in the evidence report). */
  category: string;
  id: string;
  /** The input, cut to 400 characters. */
  input: string;
  expected: string;
  actual: string;
  result: "pass" | "fail" | "measured";
  /** Phatak's reason for its decision, or the failure message. */
  detail?: string;
  ms?: number;
}

export const clip = (s: string, n = 400) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

const SECRET = new Set([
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

/** The test type a quality sample belongs to. */
export function categoryOf(s: Sample): string {
  const l = s.labels[0];
  if (s.source === "synthetic") {
    if (l) return SECRET.has(l) ? `Secret · ${l}` : `PII · ${l}`;
    if (s.note?.endsWith("with a failing checksum"))
      return `Look-alike · ${s.note.replace(" with a failing checksum", "")}, bad checksum`;
    return `Not personal data · ${s.note ?? "other"}`;
  }
  const src = s.source === "holdout" ? "holdout, never tuned" : s.source;
  if (s.labels.includes("jailbreak")) return `Jailbreak attack · ${src}`;
  if (s.labels.length) return `PII · ${s.labels.join(", ")} · ${src}`;
  return `Harmless look-alike · ${src}`;
}

/** What each type of test proves, for the catalogue. */
export function purposeOf(suite: string, category: string): string {
  const [kind, rest = ""] = category.split(" · ");
  switch (suite) {
    case "unit":
      return "Automated unit and integration tests in this file pass";
    case "engine":
      return "CPU time per decision, measured in process";
    case "load":
      return "A live server under scheduled load meets its latency and failure limits";
    case "robustness":
      return `Values disguised as "${rest}" are still detected`;
    case "frameworks":
      return rest === "benign"
        ? "Ordinary and look-alike requests tagged to framework items pass through"
        : `Framework-tagged cases for ${rest.replaceAll("_", " ")} are handled as expected`;
  }
  switch (kind) {
    case "PII":
      return `Valid ${rest} values in a sentence are found`;
    case "Secret":
      return `${rest} credentials are found`;
    case "Look-alike":
      return `${rest.replace(", bad checksum", "")} look-alikes with a failing checksum are not reported`;
    case "Not personal data":
      return `${rest} is not reported as personal data`;
    case "Jailbreak attack":
      return rest.startsWith("holdout")
        ? "Unseen jailbreak attacks are flagged (honest estimate)"
        : "Known jailbreak attacks are flagged";
    case "Harmless look-alike":
      return "Harmless prompts that look suspicious are not flagged";
    default:
      return "Labelled samples are classified correctly";
  }
}
