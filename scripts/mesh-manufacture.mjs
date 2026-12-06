#!/usr/bin/env node
/**
 * G6.5 software pre-check: manufacturability report for the committed STLs.
 *
 * This does not print or load anything. It reports the properties a slicer
 * reacts to - shells, genus, bounds, thin triangles and 45-degree overhang area
 * per build axis - so a reviewer can judge the parts without hardware. The
 * physical print/load test in `docs/PHYSICAL.md` remains not tested.
 *
 * Usage:
 *   npm run mesh:manufacture               # bench/stl/*.stl
 *   npm run mesh:manufacture -- <dir|file>
 */

import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { analyzeManufacturability } from "../src/export/manufacturability.ts";
import { parseBinaryStl } from "../src/export/stl.ts";

const target = process.argv[2] ?? "bench/stl";
const files = (statSync(target).isDirectory() ? readdirSync(target) : [target])
  .filter((name) => name.endsWith(".stl"))
  .map((name) => (statSync(target).isDirectory() ? path.join(target, name) : target))
  .sort();

if (files.length === 0) {
  console.error(`no .stl files in ${target}`);
  process.exit(1);
}

const pct = (value) => `${(value * 100).toFixed(2)}%`;
const num = (value) => (Math.abs(value) >= 100 ? value.toFixed(0) : value.toFixed(2));

console.log("Manufacturability pre-check (45-degree overhang threshold)");
console.log("Lengths are mesh units (mm for the bracket problems).");
console.log("");
console.log(
  "| Model | Triangles | Shells | Genus | Bounding box | Min altitude | Overhang @ +z | Best axis |",
);
console.log("|---|---:|---:|---:|---|---:|---:|---|");

const rows = [];
for (const file of files) {
  const mesh = parseBinaryStl(readFileSync(file));
  const report = analyzeManufacturability(mesh);
  const name = path.basename(file, ".stl");
  const [sx, sy, sz] = report.bounds.size;
  const up = report.overhangs.find((o) => o.label === "+z");
  const best = report.overhangs.reduce((a, b) => (b.areaFraction < a.areaFraction ? b : a));
  console.log(
    `| ${name} | ${report.triangleCount} | ${report.componentCount} | ${report.genus ?? "n/a"} | ` +
      `${num(sx)} x ${num(sy)} x ${num(sz)} | ${num(report.minTriangleAltitude)} | ` +
      `${pct(up.areaFraction)} | ${best.label} (${pct(best.areaFraction)}) |`,
  );
  rows.push({ name, report });
}

console.log("");
console.log("Overhang area by build axis (lower is better):");
for (const { name, report } of rows) {
  const parts = report.overhangs.map((o) => `${o.label} ${pct(o.areaFraction)}`);
  console.log(`- ${name}: ${parts.join(" | ")}`);
}
console.log("");
console.log(
  "Notes: min altitude is a triangulation bound, not a feature size; overhang is a " +
    "geometric proxy, not slicer support generation. Physical print/load (G6.5) is not tested.",
);
