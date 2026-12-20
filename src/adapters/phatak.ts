/**
 * The Phatak adapter: POST /v1/check, the shape Phatak's TypeScript server and Rust gateway
 * both speak. With `policyYaml` the policy travels with each request (the server's playground),
 * so a run needs nothing installed on the server beyond the checks the policy names.
 */
import type { Decision, Finding, Stage } from "../types.js";
import type { Adapter, CheckRequest } from "./index.js";

export interface PhatakOptions {
  url: string;
  policy: string;
  apiKey?: string;
  policyYaml?: string;
  timeoutMs?: number;
}

export function phatakAdapter(o: PhatakOptions): Adapter {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    ...(o.apiKey ? { authorization: `Bearer ${o.apiKey}` } : {}),
  };
  return {
    name: "phatak",
    async check(req: CheckRequest): Promise<Decision> {
      for (let attempt = 0; ; attempt++) {
        const t0 = performance.now();
        const res = await fetch(new URL("/v1/check", o.url), {
          method: "POST",
          headers,
          signal: AbortSignal.timeout(o.timeoutMs ?? 15_000),
          body: JSON.stringify({
            policy: o.policy,
            stage: req.stage satisfies Stage,
            ...(req.content !== undefined ? { content: req.content } : {}),
            ...(req.tool ? { tool: req.tool } : {}),
            ...(req.history ? { history: req.history } : {}),
            ...(req.sessionId ? { context: { session_id: req.sessionId } } : {}),
            ...(o.policyYaml ? { policy_yaml: o.policyYaml } : {}),
          }),
        });
        const latencyMs = performance.now() - t0;
        // A whole suite in one burst trips a server's own rate limit; wait it out rather than
        // scoring it as a miss.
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
        const d = (await res.json()) as {
          action?: string;
          findings?: Finding[];
          reason?: string;
        };
        return {
          action: (d.action ?? "allow") as Decision["action"],
          findings: d.findings ?? [],
          reason: d.reason ?? "",
          latencyMs,
        };
      }
    },
  };
}
