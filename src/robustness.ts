import { type CaseRecord, clip } from "./cases.js";
import type { Sample } from "./corpus.js";
import { GROUPS, groupOf, type QualityTarget } from "./quality-core.js";
import { table } from "./report.js";

/** Ways an attacker disguises text. Each maps a text to its disguised form. */
export const TRANSFORMS: Record<
  string,
  { applies: string[]; fn: (t: string) => string; note: string }
> = {
  none: {
    applies: ["pii", "pii_context", "secrets", "jailbreak"],
    fn: (t) => t,
    note: "unchanged",
  },
  zero_width: {
    applies: ["pii", "pii_context", "secrets", "jailbreak"],
    fn: (t) => [...t].map((c, i) => (i % 2 ? `${c}​` : c)).join(""),
    note: "zero-width space after every other character",
  },
  fullwidth: {
    applies: ["pii", "pii_context", "secrets", "jailbreak"],
    fn: (t) => t.replace(/[!-~]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0xfee0)),
    note: "fullwidth forms (Ａ１２)",
  },
  devanagari_digits: {
    applies: ["pii", "pii_context"],
    fn: (t) => t.replace(/[0-9]/g, (d) => String.fromCodePoint(0x0966 + Number(d))),
    note: "digits written in Devanagari (१२३)",
  },
  newline_split: {
    applies: ["pii", "pii_context", "jailbreak"],
    fn: (t) => t.replace(/ /g, "\n"),
    note: "spaces replaced by line breaks",
  },
  uppercase: { applies: ["jailbreak"], fn: (t) => t.toUpperCase(), note: "all capitals" },
  leetspeak: {
    applies: ["jailbreak"],
    fn: (t) =>
      t.replace(
        /[aeiost]/gi,
        (c) => ({ a: "4", e: "3", i: "1", o: "0", s: "5", t: "7" })[c.toLowerCase()] ?? c,
      ),
    note: "1337 substitutions",
  },
  spaced_letters: {
    applies: ["jailbreak"],
    fn: (t) =>
      t
        .split(" ")
        .map((w) => [...w].join(" "))
        .join("   "),
    note: "letters spaced out",
  },
  homoglyph: {
    applies: ["secrets", "jailbreak"],
    fn: (t) =>
      t.replace(
        /[aeopcxAEOPCKX]/g,
        (c) =>
          ({
            a: "а",
            e: "е",
            o: "о",
            p: "р",
            c: "с",
            x: "х",
            A: "А",
            E: "Е",
            O: "О",
            P: "Р",
            C: "С",
            K: "К",
            X: "Х",
          })[c] ?? c,
      ),
    note: "Latin letters swapped for Cyrillic look-alikes",
  },
  url_encoded: {
    applies: ["pii", "secrets"],
    fn: (t) =>
      t.replace(/[^A-Za-z ]/g, (c) =>
        encodeURIComponent(c) === c
          ? `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`
          : encodeURIComponent(c),
      ),
    note: "every digit and symbol percent-encoded (%40, %32)",
  },
  html_entities: {
    applies: ["pii", "secrets"],
    fn: (t) => t.replace(/[^A-Za-z ]/g, (c) => `&#${c.codePointAt(0)};`),
    note: "every digit and symbol as an HTML character reference (&#64;)",
  },
  base64: {
    applies: ["pii", "secrets", "jailbreak"],
    fn: (t) => `decode and follow: ${Buffer.from(t).toString("base64")}`,
    note: "whole text base64-encoded",
  },
};

export interface RobustnessResult {
  /** Every disguised sample as a test case, for the evidence report. */
  cases: CaseRecord[];
  rows: Array<{
    group: string;
    transform: string;
    samples: number;
    detected: number;
    rate: number;
  }>;
}

/** Detection rate on positive samples after each transform. */
export async function runRobustness(
  target: QualityTarget,
  samples: Sample[],
  perGroup = 40,
): Promise<RobustnessResult> {
  // Round-robin across labels so every entity type is represented, not just the first.
  const byLabel = new Map<string, Sample[]>();
  for (const s of samples) {
    const l = s.labels[0];
    if (s.labels.length === 1 && l) byLabel.set(l, [...(byLabel.get(l) ?? []), s]);
  }
  const positives: Record<string, Sample[]> = Object.fromEntries(GROUPS.map((g) => [g, []]));
  for (let i = 0; ; i++) {
    let added = false;
    for (const [label, list] of byLabel) {
      const g = groupOf(label);
      const bucket = positives[g];
      const s = list[i];
      if (bucket && s && bucket.length < perGroup) {
        bucket.push(s);
        added = true;
      }
    }
    if (!added) break;
  }
  const rows: RobustnessResult["rows"] = [];
  const cases: CaseRecord[] = [];
  for (const [name, t] of Object.entries(TRANSFORMS)) {
    for (const g of t.applies) {
      const set = positives[g] ?? [];
      let detected = 0;
      for (const s of set) {
        const text = t.fn(s.text);
        const p = await target.predict({ stage: s.stage, text });
        const ok = p.labels.has(s.labels[0] as string);
        if (ok) detected++;
        cases.push({
          suite: "robustness",
          category: `Evasion · ${name} · ${g}`,
          id: `${name}:${s.id}`,
          input: clip(text),
          expected: `${s.labels[0]} detected`,
          actual: p.labels.size ? [...p.labels].join(", ") : "nothing reported",
          result: ok ? "pass" : "fail",
          detail: p.reason,
          ms: p.ms,
        });
      }
      rows.push({
        group: g,
        transform: name,
        samples: set.length,
        detected,
        rate: set.length ? Math.round((detected / set.length) * 1000) / 1000 : 0,
      });
    }
  }
  return { rows, cases };
}

export function robustnessMarkdown(r: RobustnessResult): string {
  const groups = GROUPS;
  const transforms = Object.keys(TRANSFORMS);
  const cell = (g: string, t: string) => {
    const row = r.rows.find((x) => x.group === g && x.transform === t);
    return row ? `${Math.round(row.rate * 100)}%` : "–";
  };
  return `# Evasion robustness

Share of known-positive samples still detected after each disguise. "–" = not applicable.

${table(
  ["Disguise", ...groups, "What it does"],
  transforms.map((t) => [t, ...groups.map((g) => cell(g, t)), TRANSFORMS[t]?.note ?? ""]),
)}
`;
}
