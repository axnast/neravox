#!/usr/bin/env node
/**
 * Regenerates the benchmark tables in docs/BENCHMARKS.md from bench/results/*.json.
 *
 * The point is provenance: every number in the docs is a file produced by a
 * real run on a named device, and the table is never edited by hand. Run
 * `npm run bench` to rewrite the tables, `npm run bench:check` in CI to
 * validate the records without touching the docs.
 */
import { readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const ROOT = process.cwd();
const RESULTS_DIR = path.join(ROOT, "bench", "results");
const DOC = path.join(ROOT, "docs", "BENCHMARKS.md");
const BEGIN = "<!-- bench:begin -->";
const END = "<!-- bench:end -->";
const CHECK_ONLY = process.argv.includes("--check");

const GIB = 1024 ** 3;

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "—";
  if (bytes >= GIB) return `${(bytes / GIB).toFixed(2)} GiB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(0)} MiB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)} KiB`;
  return `${bytes} B`;
}

function cell(value) {
  return String(value ?? "—")
    .replace(/\|/g, "\\|")
    .replace(/\n/g, " ");
}

function table(headers, rows) {
  const head = `| ${headers.map(cell).join(" | ")} |`;
  const rule = `| ${headers.map(() => "---").join(" | ")} |`;
  const body = rows.map((row) => `| ${row.map(cell).join(" | ")} |`).join("\n");
  return rows.length
    ? `${head}\n${rule}\n${body}`
    : `${head}\n${rule}\n| _no runs recorded_ |${headers
        .slice(1)
        .map(() => " |")
        .join("")}`;
}

function shortDate(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toISOString().replace(".000Z", "Z").replace("T", " ").slice(0, 16);
}

async function loadRecords() {
  let names;
  try {
    names = await readdir(RESULTS_DIR);
  } catch {
    return { records: [], problems: [] };
  }

  const records = [];
  const problems = [];
  for (const name of names.filter((n) => n.endsWith(".json")).sort()) {
    const file = path.join(RESULTS_DIR, name);
    let parsed;
    try {
      parsed = JSON.parse(await readFile(file, "utf8"));
    } catch (error) {
      problems.push(`${name}: not valid JSON (${error.message})`);
      continue;
    }
    const issues = [...validate(parsed), ...valueIssues(parsed)];
    if (issues.length) {
      problems.push(...issues.map((issue) => `${name}: ${issue}`));
      continue;
    }
    records.push({ name, ...parsed });
  }
  records.sort((a, b) => String(a.timestamp).localeCompare(String(b.timestamp)));
  return { records, problems };
}

function validate(record) {
  const issues = [];
  if (typeof record !== "object" || record === null) return ["not an object"];
  if (record.tool !== "neravox") issues.push('field "tool" must be "neravox"');
  if (record.schema !== 1) issues.push('field "schema" must be 1');
  if (record.kind !== "device-probe" && record.kind !== "solve") {
    issues.push('field "kind" must be "device-probe" or "solve"');
  }
  if (typeof record.timestamp !== "string" || Number.isNaN(Date.parse(record.timestamp))) {
    issues.push('field "timestamp" must be an ISO date');
  }
  if (record.kind === "device-probe") {
    if (!record.limits || typeof record.limits.maxStorageBufferBindingSize !== "number") {
      issues.push("device-probe needs limits.maxStorageBufferBindingSize");
    }
    if (!record.adapter || typeof record.adapter !== "object")
      issues.push("device-probe needs adapter");
  }
  if (record.kind === "solve") {
    for (const key of ["problem", "elements", "ms"]) {
      if (typeof record[key] !== "number" && typeof record[key] !== "string")
        issues.push(`solve needs "${key}"`);
    }
  }
  return issues;
}

/**
 * Value gates on top of the schema check. A record can be well-formed and still
 * say something the project would not ship: a residual above the documented
 * f32 ceiling, a volume fraction that is not the one that was asked for, or a
 * browser run whose CG actually failed to converge. Schema validation cannot
 * see any of that, so it is checked here and `bench:check` fails on it.
 *
 * These are deliberately the same numbers the docs quote. Raising a threshold
 * here is a decision that needs a dated note in docs/RESULTS.md, not a tweak.
 */
const VALUE_GATES = {
  // G5.6: f32 Jacobi CG can stall on sharp-β design states; the record calls
  // this a known limitation. Anything at or above 1 means the solve diverged.
  maxWorstResidual: 0.5,
  // The volume constraint is enforced on the projected field to 1e-4 relative
  // (volumeTolerance); a recorded run that misses its own target by more than
  // this is not the run the docs describe.
  maxVolumeError: 1e-4,
  // G4.1/G4.2 smoother convergence factors, quoted in docs/RESULTS.md.
  maxRho: 0.25,
};

function valueIssues(record) {
  const issues = [];
  if (record.kind !== "solve") return issues;
  if (typeof record.worstResidual === "number") {
    if (!(record.worstResidual >= 0) || !Number.isFinite(record.worstResidual)) {
      issues.push(`worstResidual is not a finite non-negative number: ${record.worstResidual}`);
    } else if (record.worstResidual > VALUE_GATES.maxWorstResidual) {
      issues.push(
        `worstResidual ${record.worstResidual} exceeds the recorded f32 ceiling ` +
          `${VALUE_GATES.maxWorstResidual} (G5.6)`,
      );
    }
  }
  if (typeof record.volumeFraction === "number") {
    const v = record.volumeFraction;
    if (!(v > 0 && v < 1)) {
      issues.push(`volumeFraction ${v} is not a fraction in (0, 1)`);
    } else if (typeof record.targetVolumeFraction === "number") {
      const err = Math.abs(v - record.targetVolumeFraction);
      if (err > VALUE_GATES.maxVolumeError) {
        issues.push(
          `volumeFraction ${v} misses its target ${record.targetVolumeFraction} ` +
            `by ${err.toExponential(2)} (limit ${VALUE_GATES.maxVolumeError})`,
        );
      }
    }
  }
  if (typeof record.rho === "number" && record.rho > VALUE_GATES.maxRho) {
    issues.push(`rho ${record.rho} exceeds the smoother gate ${VALUE_GATES.maxRho}`);
  }
  return issues;
}

function render(records) {
  const probes = records.filter((r) => r.kind === "device-probe");
  const solves = records.filter((r) => r.kind === "solve");

  const probeTable = table(
    [
      "Captured (UTC)",
      "Adapter",
      "Fallback",
      "Storage binding",
      "1M-element solve",
      "Resident",
      "Max grid",
    ],
    probes.map((r) => {
      const adapter =
        [r.adapter.vendor, r.adapter.architecture, r.adapter.device].filter(Boolean).join(" · ") ||
        r.adapter.description ||
        "unnamed";
      const binding = r.limits.maxStorageBufferBindingSize;
      // The committed 2026-12-01 record predates the 0.3.0 capacity model and
      // carries the old field name; it is evidence, not something to rewrite.
      // Accept either, preferring the current one.
      const fits = r.capacity?.millionElementSolveFits ?? r.capacity?.millionElementFieldFits;
      // The committed 2026-12-01 record predates the 0.3.0 capacity model and
      // carries only the old field names. Its grid figure was computed with
      // the old 12-byte-field model; say so rather than printing it as if it
      // were the current number.
      const current = typeof r.capacity?.residentBytesPerElement === "number";
      return [
        shortDate(r.timestamp),
        adapter,
        r.isFallbackAdapter ? "**yes**" : "no",
        formatBytes(binding),
        fits === undefined ? "-" : fits ? "fits" : "**does not fit**",
        current ? `${r.capacity.residentBytesPerElement} B/elem` : "*(pre-0.3.0 model)*",
        current && r.capacity?.approxMaxGridSide
          ? `≈ ${r.capacity.approxMaxGridSide}³`
          : current
            ? "-"
            : "recompute with 0.3.0",
      ];
    }),
  );

  const solveTable = table(
    [
      "Captured (UTC)",
      "Problem",
      "Grid",
      "Elements",
      "CG its",
      "Solve",
      "Total",
      "Device",
      "Commit",
    ],
    solves.map((r) => {
      const sha = r.gitSha ?? r.provenance?.gitSha;
      const device = r.adapter?.description || r.adapter?.vendor || r.provenance?.device || "—";
      return [
        shortDate(r.timestamp),
        r.problem,
        r.grid,
        typeof r.elements === "number" ? r.elements.toLocaleString("en-US") : r.elements,
        r.cgIterations,
        typeof r.solveMs === "number" ? `${r.solveMs.toFixed(1)} ms` : "—",
        typeof r.ms === "number"
          ? r.ms >= 1000
            ? `${(r.ms / 1000).toFixed(1)} s`
            : `${r.ms.toFixed(1)} ms`
          : r.ms,
        device,
        sha ? `\`${String(sha).slice(0, 7)}\`` : "—",
      ];
    }),
  );

  return [
    "### Device probes",
    "",
    "Raw limit records. Anything shipped as a benchmark must be reproducible on",
    "hardware with these limits.",
    "",
    probeTable,
    "",
    "### Solves",
    "",
    "One row per end-to-end optimization run, including the M6 held-out pass.",
    "",
    solveTable,
  ].join("\n");
}

const { records, problems } = await loadRecords();

if (problems.length) {
  console.error(`bench: ${problems.length} problem(s) in bench/results:`);
  for (const problem of problems) console.error(`  - ${problem}`);
  process.exitCode = 1;
  if (CHECK_ONLY) process.exit();
}

if (CHECK_ONLY) {
  console.log(`bench:check — ${records.length} record(s) valid, ${problems.length} problem(s).`);
  process.exit();
}

let doc;
try {
  doc = await readFile(DOC, "utf8");
} catch {
  console.error(`bench: cannot read ${path.relative(ROOT, DOC)}`);
  process.exit(1);
}

const begin = doc.indexOf(BEGIN);
const end = doc.indexOf(END);
if (begin === -1 || end === -1 || end < begin) {
  console.error(`bench: ${path.relative(ROOT, DOC)} is missing the ${BEGIN} / ${END} markers`);
  process.exit(1);
}

const next = `${doc.slice(0, begin + BEGIN.length)}\n${render(records)}\n${doc.slice(end)}`;
if (next === doc) {
  console.log(`bench: no changes (${records.length} record(s)).`);
} else {
  await writeFile(DOC, next, "utf8");
  console.log(`bench: wrote ${records.length} record(s) into ${path.relative(ROOT, DOC)}.`);
}
