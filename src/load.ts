import { type ChildProcess, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { Agent, request } from "undici";
import { makePrompt } from "./corpus.js";
import { table } from "./report.js";
import { Rng } from "./rng.js";
import { type LatencySummary, summarise } from "./stats.js";

/**
 * Open-loop HTTP load generator. Requests are sent on a fixed schedule whatever the
 * server's speed, and latency is measured from when each request was DUE, not when it
 * was sent. A closed-loop tool (send, wait, send) slows down with the server and hides
 * queueing delay ("coordinated omission"); this one doesn't.
 */

export interface Phase {
  seconds: number;
  /** Requests per second at the start of the phase... */
  rps: number;
  /** ...ramping linearly to this by its end (default: same as rps). */
  rpsEnd?: number;
}

export interface Scenario {
  name: string;
  description: string;
  phases: Phase[];
  /** Prompt size mix: [characters, weight]. */
  sizes: Array<[number, number]>;
  /** Share of requests that are tool-call authorisations instead of content checks. */
  toolShare: number;
}

export const SCENARIOS: Record<string, Scenario> = {
  smoke: {
    name: "smoke",
    description: "10 s at 20 req/s: is everything wired up?",
    phases: [{ seconds: 10, rps: 20 }],
    sizes: [[1000, 1]],
    toolShare: 0.2,
  },
  steady: {
    name: "steady",
    description: "60 s at a constant rate (set with --rps, default 200)",
    phases: [{ seconds: 60, rps: 200 }],
    sizes: [
      [500, 3],
      [2000, 5],
      [8000, 2],
    ],
    toolShare: 0.2,
  },
  ramp: {
    name: "ramp",
    description:
      "Rate climbs linearly from 10 to --rps (default 2000) over 120 s, to find the knee",
    phases: [{ seconds: 120, rps: 10, rpsEnd: 2000 }],
    sizes: [
      [500, 3],
      [2000, 5],
      [8000, 2],
    ],
    toolShare: 0.2,
  },
  spike: {
    name: "spike",
    description: "30 s at 50 req/s, a 15 s spike at 20× (or --rps), then 30 s back at 50",
    phases: [
      { seconds: 30, rps: 50 },
      { seconds: 15, rps: 1000 },
      { seconds: 30, rps: 50 },
    ],
    sizes: [[2000, 1]],
    toolShare: 0.2,
  },
  soak: {
    name: "soak",
    description: "10 min at a constant rate (--rps, default 100): leaks and drift",
    phases: [{ seconds: 600, rps: 100 }],
    sizes: [
      [500, 3],
      [2000, 5],
      [8000, 2],
    ],
    toolShare: 0.2,
  },
};

export interface LoadOptions {
  url: string;
  apiKey?: string;
  policy: string;
  scenario: Scenario;
  seed: number;
  /** Requests allowed in flight before the client itself starts dropping (client protection). */
  maxInFlight: number;
  timeoutMs: number;
  /** p99 latency target used to find the knee in a ramp. */
  sloMs: number;
  /** PID of the server, to sample its CPU and memory (Linux /proc). */
  serverPid?: number;
}

interface SecondBucket {
  second: number;
  target_rps: number;
  sent: number;
  ok: number;
  rejected_429: number;
  shed_503: number;
  errors: number;
  client_dropped: number;
  latencies: number[];
  server_cpu_pct?: number;
  server_rss_mb?: number;
}

/** Process CPU% and RSS from /proc (Linux); undefined elsewhere. */
function procSampler(pid: number | undefined) {
  if (!pid) return () => ({});
  const tick = 100; // USER_HZ on Linux
  let last: { t: number; cpu: number } | undefined;
  return () => {
    try {
      const stat = readFileSync(`/proc/${pid}/stat`, "utf8").split(") ")[1]?.split(" ") ?? [];
      const cpu = (Number(stat[11]) + Number(stat[12])) / tick;
      const rssKb = Number(
        /VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${pid}/status`, "utf8"))?.[1] ?? 0,
      );
      const t = performance.now() / 1000;
      const pct = last ? ((cpu - last.cpu) / (t - last.t)) * 100 : undefined;
      last = { t, cpu };
      return {
        ...(pct !== undefined ? { server_cpu_pct: Math.round(pct) } : {}),
        server_rss_mb: Math.round(rssKb / 1024),
      };
    } catch {
      return {};
    }
  };
}

export interface LoadResult {
  scenario: string;
  duration_s: number;
  requests: {
    scheduled: number;
    ok: number;
    rejected_429: number;
    shed_503: number;
    errors: number;
    client_dropped: number;
  };
  achieved_ok_rps: number;
  /** From when each request was due (includes queueing): what users feel. */
  latency_ms: LatencySummary;
  timeline: Array<Omit<SecondBucket, "latencies"> & { p50_ms: number; p99_ms: number }>;
  /** Highest offered rate whose second still met the SLO with < 1% errors (ramps). */
  knee_rps?: number;
  server?: { cpu_pct_max?: number; cpu_pct_mean?: number; rss_mb_max?: number };
}

export async function runLoad(o: LoadOptions): Promise<LoadResult> {
  const rng = new Rng(o.seed);
  const dispatcher = new Agent({
    connections: Math.min(o.maxInFlight, 1024),
    pipelining: 1,
    keepAliveTimeout: 10_000,
  });
  const weights = o.scenario.sizes.reduce((a, [, w]) => a + w, 0);
  // A pool of pre-built bodies, so generating JSON doesn't cost the client CPU mid-run.
  const pool = Array.from({ length: 200 }, (_, i) => {
    if (rng.chance(o.scenario.toolShare)) {
      return {
        path: "/v1/tools/authorize",
        body: JSON.stringify({
          policy: o.policy,
          tool: rng.pick(["issue_refund", "lookup_order", "delete_customer"]),
          args: { amount: rng.int(100, 20_000), currency: "INR" },
          context: { session_id: `load-${i % 50}` },
        }),
      };
    }
    // Weighted pick of a prompt size.
    let r = rng.next() * weights;
    let size = o.scenario.sizes.at(-1)?.[0] ?? 1000;
    for (const [chars, w] of o.scenario.sizes) {
      r -= w;
      if (r < 0) {
        size = chars;
        break;
      }
    }
    return {
      path: "/v1/check",
      body: JSON.stringify({
        policy: o.policy,
        stage: "input",
        content: makePrompt(rng, size),
        context: { session_id: `load-${i % 50}` },
      }),
    };
  });
  const headers: Record<string, string> = {
    "content-type": "application/json",
    ...(o.apiKey ? { authorization: `Bearer ${o.apiKey}` } : {}),
  };

  const total = o.scenario.phases.reduce((a, p) => a + p.seconds, 0);
  const buckets: SecondBucket[] = Array.from({ length: Math.ceil(total) }, (_, s) => ({
    second: s,
    target_rps: 0,
    sent: 0,
    ok: 0,
    rejected_429: 0,
    shed_503: 0,
    errors: 0,
    client_dropped: 0,
    latencies: [],
  }));
  const rateAt = (t: number) => {
    let start = 0;
    for (const p of o.scenario.phases) {
      if (t < start + p.seconds)
        return p.rps + ((p.rpsEnd ?? p.rps) - p.rps) * ((t - start) / p.seconds);
      start += p.seconds;
    }
    return 0;
  };
  const sample = procSampler(o.serverPid);
  sample();

  let inFlight = 0;
  let n = 0;
  const all: number[] = [];
  const pending = new Set<Promise<void>>();
  const t0 = performance.now();
  let due = 0; // seconds since start when the next request is due

  const fire = (dueAt: number) => {
    const b = buckets[Math.min(buckets.length - 1, Math.floor(dueAt))] as SecondBucket;
    b.sent++;
    if (inFlight >= o.maxInFlight) {
      b.client_dropped++;
      return;
    }
    const req = pool[n++ % pool.length] as { path: string; body: string };
    inFlight++;
    const p = request(new URL(req.path, o.url), {
      method: "POST",
      headers,
      body: req.body,
      dispatcher,
      headersTimeout: o.timeoutMs,
      bodyTimeout: o.timeoutMs,
    })
      .then(async (res) => {
        await res.body.dump();
        const lat = performance.now() - (t0 + dueAt * 1000);
        if (res.statusCode === 200) {
          b.ok++;
          b.latencies.push(lat);
          all.push(lat);
        } else if (res.statusCode === 429) b.rejected_429++;
        else if (res.statusCode === 503) b.shed_503++;
        else b.errors++;
      })
      .catch(() => {
        b.errors++;
      })
      .finally(() => {
        inFlight--;
        pending.delete(p);
      });
    pending.add(p);
  };

  // Per-second bookkeeping (target rate, server CPU and memory) on its own timer.
  const sampler = setInterval(() => {
    const sec = Math.floor((performance.now() - t0) / 1000) - 1;
    const b = buckets[sec];
    if (b) Object.assign(b, sample());
  }, 1000);
  for (const b of buckets) b.target_rps = Math.round(rateAt(b.second + 0.5));
  await new Promise<void>((resolve) => {
    const loop = () => {
      const now = (performance.now() - t0) / 1000;
      // Send everything that has fallen due, on schedule.
      while (due <= now && due < total) {
        fire(due);
        due += 1 / Math.max(rateAt(due), 0.001);
      }
      if (due >= total) return resolve();
      // Sleep until the next request is due, rather than spinning the client's CPU.
      const wait = (due - (performance.now() - t0) / 1000) * 1000;
      if (wait > 2) setTimeout(loop, wait - 1);
      else setImmediate(loop);
    };
    loop();
  });
  clearInterval(sampler);
  await Promise.allSettled([...pending]);
  await dispatcher.close();

  const timeline = buckets.map(({ latencies, ...b }) => {
    const s = summarise(latencies);
    return { ...b, p50_ms: s.p50, p99_ms: s.p99 };
  });
  const sum = (k: keyof SecondBucket) => buckets.reduce((a, b) => a + (b[k] as number), 0);
  let knee: number | undefined;
  for (const b of timeline) {
    // Anything not served counts against the knee, rate-limited requests included.
    const failures = b.sent - b.ok;
    if (b.sent > 0 && b.p99_ms <= o.sloMs && failures / b.sent < 0.01 && b.ok > 0)
      knee = Math.max(knee ?? 0, b.target_rps);
  }
  const cpu = timeline.map((b) => b.server_cpu_pct).filter((v): v is number => v !== undefined);
  const rss = timeline.map((b) => b.server_rss_mb).filter((v): v is number => v !== undefined);
  return {
    scenario: o.scenario.name,
    duration_s: Math.round(((performance.now() - t0) / 1000) * 10) / 10,
    requests: {
      scheduled: sum("sent"),
      ok: sum("ok"),
      rejected_429: sum("rejected_429"),
      shed_503: sum("shed_503"),
      errors: sum("errors"),
      client_dropped: sum("client_dropped"),
    },
    achieved_ok_rps: Math.round(sum("ok") / total),
    latency_ms: summarise(all),
    timeline,
    ...(knee !== undefined ? { knee_rps: knee } : {}),
    ...(cpu.length || rss.length
      ? {
          server: {
            ...(cpu.length
              ? {
                  cpu_pct_max: Math.max(...cpu),
                  cpu_pct_mean: Math.round(cpu.reduce((a, b) => a + b, 0) / cpu.length),
                }
              : {}),
            ...(rss.length ? { rss_mb_max: Math.max(...rss) } : {}),
          },
        }
      : {}),
  };
}

/** Starts a local Phatak for the run, with its own API key; returns how to reach and stop it. */
export async function spawnServer(opts: {
  root: string;
  port: number;
  policyDir: string;
  env?: Record<string, string>;
}): Promise<{ url: string; apiKey: string; pid: number; stop: () => void; child: ChildProcess }> {
  const apiKey = randomBytes(32).toString("hex");
  const child = spawn(process.execPath, ["packages/server/dist/main.js"], {
    cwd: opts.root,
    env: {
      ...process.env,
      PORT: String(opts.port),
      PHATAK_HOST: "127.0.0.1",
      PHATAK_POLICY_DIR: opts.policyDir,
      PHATAK_API_KEYS: apiKey,
      PHATAK_AUDIT_LOG: "none",
      ...opts.env,
    },
    stdio: ["ignore", "ignore", "inherit"],
  });
  const url = `http://127.0.0.1:${opts.port}`;
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(`${url}/readyz`)).ok) break;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  return { url, apiKey, pid: child.pid as number, child, stop: () => child.kill("SIGTERM") };
}

export function loadMarkdown(r: LoadResult, o: { url: string; slo: number }): string {
  const req = r.requests;
  const pct = (n: number) => (req.scheduled ? `${((n / req.scheduled) * 100).toFixed(1)}%` : "0%");
  const step = Math.max(1, Math.ceil(r.timeline.length / 40));
  return `# Load test: ${r.scenario}

Target ${o.url}. Open-loop schedule; latency is measured from when each request was due, so queueing delay is included.

${table(
  ["Result", "Value"],
  [
    ["Requests scheduled", req.scheduled.toLocaleString("en-US")],
    ["Succeeded (200)", `${req.ok.toLocaleString("en-US")} (${pct(req.ok)})`],
    ["Rate-limited (429)", `${req.rejected_429} (${pct(req.rejected_429)})`],
    ["Shed by back pressure (503)", `${req.shed_503} (${pct(req.shed_503)})`],
    ["Errors and timeouts", `${req.errors} (${pct(req.errors)})`],
    [
      "Dropped by the client (too many in flight)",
      `${req.client_dropped} (${pct(req.client_dropped)})`,
    ],
    ["Successful requests per second", r.achieved_ok_rps],
    [
      "Latency p50 / p95 / p99 / max",
      `${r.latency_ms.p50} / ${r.latency_ms.p95} / ${r.latency_ms.p99} / ${r.latency_ms.max} ms`,
    ],
    ...(r.knee_rps !== undefined
      ? [
          [
            `Knee: highest offered rate meeting p99 ≤ ${o.slo} ms with < 1% failures`,
            `${r.knee_rps} req/s`,
          ] as [string, string | number],
        ]
      : []),
    ...(r.server
      ? [
          [
            "Server CPU mean / max",
            `${r.server.cpu_pct_mean ?? "–"}% / ${r.server.cpu_pct_max ?? "–"}%`,
          ] as [string, string],
          ["Server memory max (RSS)", `${r.server.rss_mb_max ?? "–"} MB`] as [string, string],
        ]
      : []),
  ],
)}

## Timeline${step > 1 ? ` (every ${step} s)` : ""}

${table(
  [
    "Second",
    "Offered/s",
    "OK",
    "429",
    "503",
    "Errors",
    "p50 ms",
    "p99 ms",
    "Server CPU %",
    "RSS MB",
  ],
  r.timeline
    .filter((_, i) => i % step === 0)
    .map((b) => [
      b.second,
      b.target_rps,
      b.ok,
      b.rejected_429,
      b.shed_503,
      b.errors + b.client_dropped,
      b.p50_ms,
      b.p99_ms,
      b.server_cpu_pct ?? "–",
      b.server_rss_mb ?? "–",
    ]),
)}
`;
}
