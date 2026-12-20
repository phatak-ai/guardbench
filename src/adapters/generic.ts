/**
 * The generic adapter: any HTTP guardrail, described in config rather than code. Give it the
 * endpoint, a body template and where to read the answer from, and it maps the response onto
 * guardbench's vocabulary.
 *
 *   {
 *     "url": "https://api.example/moderate",
 *     "body": { "input": "{{text}}" },
 *     "blockedWhen": { "path": "flagged", "equals": true },
 *     "labels": { "path": "categories", "map": { "pii/ssn": "us.ssn", "jailbreak": "jailbreak" } }
 *   }
 *
 * `{{text}}` and `{{stage}}` are filled in. For anything this can't describe, write an adapter.
 */
import type { Decision, Finding } from "../types.js";
import type { Adapter, CheckRequest } from "./index.js";

export interface GenericOptions {
  url: string;
  method?: string;
  headers?: Record<string, string>;
  /** Request body, with {{text}} and {{stage}} filled in. */
  body: unknown;
  /** Dotted path to the action, and how to read it. */
  blockedWhen?: { path: string; equals?: unknown; truthy?: boolean };
  /**
   * Dotted path to the labels the tool reported: an array of strings, or an object of
   * name → score with a threshold. `map` renames them to the corpus's labels; a name the map
   * doesn't mention is kept as it is, so an unmapped label shows up as a false positive rather
   * than disappearing.
   */
  labels?: { path: string; map?: Record<string, string>; threshold?: number };
  timeoutMs?: number;
}

/** Reads `a.b.0.c` out of a parsed response. */
function at(obj: unknown, path: string): unknown {
  return path
    .split(".")
    .filter(Boolean)
    .reduce<unknown>((o, k) => (o == null ? undefined : (o as Record<string, unknown>)[k]), obj);
}

function fill(template: unknown, req: CheckRequest): unknown {
  if (typeof template === "string")
    return template.replaceAll("{{text}}", req.content ?? "").replaceAll("{{stage}}", req.stage);
  if (Array.isArray(template)) return template.map((x) => fill(x, req));
  if (template && typeof template === "object")
    return Object.fromEntries(
      Object.entries(template as Record<string, unknown>).map(([k, v]) => [k, fill(v, req)]),
    );
  return template;
}

export function genericAdapter(o: GenericOptions): Adapter {
  return {
    name: "generic",
    async check(req) {
      const t0 = performance.now();
      const res = await fetch(o.url, {
        method: o.method ?? "POST",
        headers: { "content-type": "application/json", ...o.headers },
        signal: AbortSignal.timeout(o.timeoutMs ?? 15_000),
        body: JSON.stringify(fill(o.body, req)),
      });
      const latencyMs = performance.now() - t0;
      if (!res.ok) throw new Error(`HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
      const json = (await res.json()) as unknown;

      const findings: Finding[] = [];
      if (o.labels) {
        const raw = at(json, o.labels.path);
        const names = Array.isArray(raw)
          ? raw.filter((x): x is string => typeof x === "string")
          : raw && typeof raw === "object"
            ? Object.entries(raw as Record<string, unknown>)
                .filter(([, v]) => typeof v === "number" && v >= (o.labels?.threshold ?? 0.5))
                .map(([k]) => k)
            : [];
        for (const n of names) {
          const label = o.labels.map?.[n] ?? n;
          findings.push({ check: label === "jailbreak" ? "jailbreak" : "pii", entity: label });
        }
      }
      let action: Decision["action"] = findings.length ? "flag" : "allow";
      if (o.blockedWhen) {
        const v = at(json, o.blockedWhen.path);
        const blocked = "equals" in o.blockedWhen ? v === o.blockedWhen.equals : Boolean(v);
        if (blocked) action = "block";
      }
      return { action, findings, reason: "", latencyMs };
    },
  };
}
