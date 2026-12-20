import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { arch, cpus, platform, totalmem } from "node:os";
import { join } from "node:path";

/** Every result file carries the same header, so runs can be compared and traced. */
export interface RunMeta {
  suite: string;
  run_id: string;
  at: string;
  git?: string;
  node: string;
  machine: { cpu: string; cores: number; memory_gb: number; platform: string };
  options: Record<string, unknown>;
}

export function runMeta(suite: string, options: Record<string, unknown>): RunMeta {
  let git: string | undefined;
  try {
    git = readFileSync(".git/HEAD", "utf8").startsWith("ref:")
      ? readFileSync(join(".git", readFileSync(".git/HEAD", "utf8").slice(5).trim()), "utf8").trim()
      : readFileSync(".git/HEAD", "utf8").trim();
  } catch {
    git = undefined;
  }
  const at = new Date().toISOString();
  return {
    suite,
    run_id: at.replace(/[:.]/g, "-"),
    at,
    ...(git ? { git: git.slice(0, 12) } : {}),
    node: process.version,
    machine: {
      cpu: cpus()[0]?.model ?? "unknown",
      cores: cpus().length,
      memory_gb: Math.round(totalmem() / 1e9),
      platform: `${platform()}-${arch()}`,
    },
    options,
  };
}

/** Writes `<dir>/<suite>.json` and `<suite>.md`. */
export function writeReport(
  dir: string,
  meta: RunMeta,
  result: unknown,
  markdown: string,
): { json: string; md: string } {
  mkdirSync(dir, { recursive: true });
  const json = join(dir, `${meta.suite}.json`);
  const md = join(dir, `${meta.suite}.md`);
  writeFileSync(json, `${JSON.stringify({ meta, result }, null, 2)}\n`);
  const header = `_Run ${meta.at}${meta.git ? ` · commit ${meta.git}` : ""} · ${meta.machine.cpu}, ${meta.machine.cores} cores · Node ${meta.node}_\n\n`;
  writeFileSync(md, markdown.replace(/^(# .*\n)/, `$1\n${header}`));
  return { json, md };
}

export function table(headers: string[], rows: Array<Array<string | number>>): string {
  const line = (cells: Array<string | number>) => `| ${cells.map(String).join(" | ")} |`;
  return [line(headers), line(headers.map(() => "---")), ...rows.map(line)].join("\n");
}
