#!/usr/bin/env node
/**
 * Run the real browser app (scripts/e2e-app.mjs) and emit a committed,
 * machine-and-commit-stamped `solve` record for `docs/BENCHMARKS.md`.
 *
 * Build first. Then:
 *   node --experimental-strip-types --no-warnings scripts/e2e-bench.mjs
 * or `npm run e2e:bench`, which builds, emits the record, and regenerates
 * `docs/BENCHMARKS.md`.
 *
 * The record is evidence from the actual shipped browser application, not a
 * synthetic CPU harness. The app commit is stamped; `dirty` records whether the
 * source tree had uncommitted changes when the run started.
 */
import { spawnSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const ROOT = process.cwd();
const E2E = path.join(ROOT, "scripts", "e2e-app.mjs");
const RESULTS_DIR = path.join(ROOT, "bench", "results");

function git(args) {
  const result = spawnSync("git", args, { cwd: ROOT, encoding: "utf8" });
  if (result.status !== 0) return "";
  return result.stdout.trim();
}

function gitOk(args) {
  return spawnSync("git", args, { cwd: ROOT, encoding: "utf8" }).status === 0;
}

function fileStamp(iso) {
  return iso.replace(/[:.]/g, "-").replace("Z", "Z");
}

const child = spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings", E2E], {
  cwd: ROOT,
  encoding: "utf8",
  env: { ...process.env },
  maxBuffer: 32 * 1024 * 1024,
});

if (child.error) throw child.error;
if (child.status !== 0) {
  process.stderr.write(child.stdout ?? "");
  process.stderr.write(child.stderr ?? "");
  throw new Error(`e2e exited with code ${child.status}`);
}

let e2e;
try {
  e2e = JSON.parse(child.stdout);
} catch (error) {
  process.stderr.write(child.stdout ?? "");
  process.stderr.write(child.stderr ?? "");
  throw new Error(`could not parse e2e JSON output: ${error.message}`, { cause: error });
}

if (!e2e.ok) {
  throw new Error(`e2e did not pass; not emitting a benchmark record. ${e2e.error ?? ""}`);
}

const run = e2e.run ?? {};
const grid = Array.isArray(run.grid) ? run.grid : [0, 0, 0];
const [nx, ny, nz] = grid;
const elements = Math.max(0, nx * ny * nz);

const appCommit = git(["rev-parse", "HEAD"]);
const commitTime = git(["show", "-s", "--format=%cI", "HEAD"]);
const commitSubject = git(["show", "-s", "--format=%s", "HEAD"]);
const commitBranch = git(["branch", "--show-current"]) || "detached";
const remote = git(["remote", "get-url", "origin"]);
const dirty = git(["status", "--porcelain", "--untracked-files=all"]).length > 0;
const insideWorkTree = gitOk(["rev-parse", "--is-inside-work-tree"]);

const timestamp = new Date().toISOString();
const cpus = os.cpus();
const deviceReport = e2e.deviceReport ?? null;
const adapter = e2e.adapter ?? deviceReport?.adapter ?? null;
const fallbackAdapter = Boolean(e2e.isFallbackAdapter ?? deviceReport?.isFallbackAdapter ?? false);
const userAgent = e2e.userAgent ?? deviceReport?.userAgent ?? null;
const limits = deviceReport?.limits ?? null;
const features = deviceReport?.features ?? [];

const machine = {
  hostname: os.hostname(),
  platform: process.platform,
  arch: process.arch,
  release: os.release(),
  node: process.version,
  cpus: cpus.length,
  cpuModel: cpus[0]?.model ?? null,
  totalMemoryBytes: os.totalmem(),
  freeMemoryBytesAtStart: os.freemem(),
  tmpdir: os.tmpdir(),
};

const provenance = {
  gitSha: appCommit || null,
  commit: appCommit || null,
  commitTime: commitTime || null,
  commitSubject: commitSubject || null,
  branch: commitBranch,
  remote: remote || null,
  insideWorkTree,
  dirty,
  sourceTree: dirty ? "dirty" : "clean",
  appBuildCommit: appCommit || null,
  recordGeneratedAt: timestamp,
  command: "npm run e2e:bench",
  workingDirectory: ROOT,
  dist: path.join(ROOT, "dist"),
  browser: e2e.browser ?? null,
  userAgent,
  adapter,
  fallbackAdapter,
  limits,
  features,
  machine,
};

const record = {
  tool: "neravox",
  schema: 1,
  kind: "solve",
  timestamp,
  source: "actual-browser-app",
  e2e: true,
  gate: "G5.6",
  problem: "cantilever-app",
  grid: `${nx}x${ny}x${nz}`,
  elements,
  dof: typeof run.dof === "number" ? run.dof : null,
  iterations: typeof run.iterations === "number" ? run.iterations : null,
  cgIterations: typeof run.cgIterations === "number" ? run.cgIterations : null,
  solveMs: typeof run.solveMs === "number" ? run.solveMs : null,
  optimizerMs: typeof run.ms === "number" ? run.ms : null,
  wallMsInsideApp: typeof run.ms === "number" ? run.ms : null,
  ms: typeof run.wallMs === "number" ? run.wallMs : typeof run.ms === "number" ? run.ms : null,
  volumeFraction: typeof run.volume === "number" ? run.volume : null,
  compliance: typeof run.compliance === "number" ? run.compliance : null,
  grayness: typeof run.grayness === "number" ? run.grayness : null,
  worstResidual: typeof run.worstResidual === "number" ? run.worstResidual : null,
  adapter,
  fallbackAdapter,
  gitSha: appCommit || null,
  path: run.path ?? (fallbackAdapter ? "cpu" : "gpu"),
  mesh: run.mesh ?? null,
  meshProblems: run.meshProblems ?? [],
  stl: e2e.stl ?? null,
  postLoadRequests: Array.isArray(e2e.postLoadRequests) ? e2e.postLoadRequests.length : null,
  zeroPostLoadRequests: Boolean(e2e.zeroPostLoadRequests),
  cpuFallback: e2e.cpuFallback ?? null,
  notes: e2e.notes ?? [],
  machine,
  provenance,
};

if (typeof record.ms !== "number" || !Number.isFinite(record.ms)) {
  throw new Error("could not determine total wall time `ms` from e2e output");
}

await mkdir(RESULTS_DIR, { recursive: true });
const fileName = `e2e-app-${fileStamp(timestamp)}-${(appCommit || "nogit").slice(0, 7)}.json`;
const recordPath = path.join(RESULTS_DIR, fileName);
await writeFile(recordPath, `${JSON.stringify(record, null, 2)}\n`, "utf8");

console.log(
  JSON.stringify(
    {
      ok: true,
      record: path.relative(ROOT, recordPath),
      gitSha: appCommit || null,
      dirty,
      timestamp,
      ms: record.ms,
      compliance: record.compliance,
      volumeFraction: record.volumeFraction,
      adapter,
      fallbackAdapter,
      machine,
    },
    null,
    2,
  ),
);
