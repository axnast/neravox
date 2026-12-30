/**
 * The design card: run a cantilever optimization on the GPU, watch it converge,
 * orbit the result, download an STL.
 *
 * This file is UI only. Every numerical step is a call into `src/fem`,
 * `src/gpu` or `src/export`; the app is not allowed a second copy of any of it.
 */

import { el } from "./dom.ts";
import { formatBytes } from "./format.ts";
import { createViewer, type Viewer } from "./viewer.ts";
import { PROBLEMS, problemById, quickGridIndex, type ProblemSpec } from "./problems.ts";
import { decodeInputs, encodeInputs } from "./permalink.ts";
import { hex8Ke } from "../core/hex8.ts";
import { GpuOperator } from "../gpu/operator.ts";
import { optimizeGpu, type GpuSimpResult } from "../gpu/simp.ts";
import { extractSurface, type SurfaceMesh } from "../export/marchingTets.ts";
import { meshStats, watertightProblems, type MeshStats } from "../export/meshStats.ts";
import { toBinaryStl } from "../export/stl.ts";
import { optimize3d } from "../fem/simp3d.ts";
import { logEvent } from "../core/log.ts";
import { gridFit, residentBytes, type Capacity } from "../gpu/device.ts";
import { releaseReadbackPool } from "../gpu/buffers.ts";
import { checkPassiveVolume } from "../sim/passive.ts";
import {
  PASSIVE_PRESETS,
  passivePreset,
  presetFractions,
  type PassivePresetId,
} from "../sim/presets.ts";

function isAbort(cause: unknown): boolean {
  return cause instanceof Error && cause.name === "AbortError";
}

export interface DesignApp {
  readonly element: HTMLElement;
  /** Most recent completed run, or null. */
  readonly lastRun: DesignRun | null;
  /** Runs the optimizer. Resolves with the finished design. */
  run(): Promise<DesignRun>;
  /** Downloads the current design as binary STL; returns the bytes written. */
  download(): Uint8Array | null;
  /** Query-string form of the current inputs, for a shareable link. */
  permalink(): string;
  /** Applies a query-string form at boot. Unknown or invalid keys are ignored. */
  applyPermalink(params: URLSearchParams): void;
}

export interface DesignRun {
  problem: string;
  grid: [number, number, number];
  iterations: number;
  compliance: number;
  volume: number;
  grayness: number;
  ms: number;
  worstResidual: number;
  mesh: MeshStats;
  meshProblems: string[];
  fieldVolume: number;
  /** Surface mesh in voxel units, kept so a download can re-scale it. */
  surface: SurfaceMesh;
  /** "gpu" when the device solves, "cpu" for the no-WebGPU fallback. */
  path: "gpu" | "cpu";
}

/** The CPU fallback runs on the main thread, so it is capped to a small grid. */
const CPU_MAX_ITERATIONS = 36;

export function createDesignApp(device: GPUDevice | null, capacity?: Capacity): DesignApp {
  const viewer: Viewer = createViewer();

  // The problem registry owns the grid list; picking a problem rebuilds the
  // grid options and resets the volume target to that problem's default.
  const problemSelect = el("select", { class: "input" });
  for (const spec of PROBLEMS) {
    problemSelect.append(el("option", { value: spec.id, text: spec.label }));
  }
  const problemNote = el("p", { class: "note" });

  const gridSelect = el("select", { class: "input" });
  function currentSpec(): ProblemSpec {
    return problemById(problemSelect.value);
  }
  function rebuildGrids(): void {
    const spec = currentSpec();
    gridSelect.replaceChildren();
    for (const [index, grid] of spec.grids.entries()) {
      const elements = grid.nx * grid.ny * grid.nz;
      // Say what the grid costs, and refuse the ones this device cannot hold.
      // The probe knows the real per-element working set now (see D13), so this
      // is a measurement, not a guess from one 12-byte field.
      const fit = capacity ? gridFit(elements, capacity) : { fits: true, reason: "ok" as const };
      const suffix = capacity
        ? ` · ${formatBytes(residentBytes(elements))}${
            fit.fits
              ? ""
              : fit.reason === "buffer"
                ? " — exceeds the buffer ceiling"
                : " — may exceed device memory"
          }`
        : "";
      gridSelect.append(
        el("option", {
          value: String(index),
          text: `${grid.label}${suffix}`,
          disabled: capacity !== undefined && !fit.fits,
        }),
      );
    }
    // The last grid is the quick one; the first is the registered default.
    // Without WebGPU the CPU path only runs the quick grid (it is on the main
    // thread and capped), and the label says so.
    if (!device) gridSelect.value = String(quickGridIndex(spec));
  }

  const iterationsInput = el("input", {
    class: "input",
    type: "number",
    min: "6",
    max: "200",
    step: "6",
    value: "72",
  });
  const volfracInput = el("input", {
    class: "input",
    type: "number",
    min: "0.1",
    max: "0.6",
    step: "0.05",
    value: String(PROBLEMS[0]!.defaultVolfrac),
  });
  const projectInput = el("input", { type: "checkbox", checked: true });
  // The optimizer is unitless (h = 1); the printer needs a unit. Default is a
  // 1 mm voxel, which is what a desktop FDM printer resolves. The scale is
  // applied at STL export and named in the file so a downloaded model is never
  // ambiguous.
  const unitSelect = el("select", { class: "input" });
  for (const [value, label] of [
    ["mm", "millimetres"],
    ["cm", "centimetres"],
    ["in", "inches"],
  ] as const) {
    unitSelect.append(el("option", { value, text: label }));
  }
  const sizeInput = el("input", {
    class: "input",
    type: "number",
    min: "0.01",
    step: "0.1",
    value: "1",
  });
  // Passive regions are the manufacturing constraint the optimizer is allowed
  // to respect. Presets only: each one is a pure function of the grid, so the
  // note below can state the exact forced fractions before the run.
  const passiveSelect = el("select", { class: "input" });
  for (const preset of PASSIVE_PRESETS) {
    passiveSelect.append(el("option", { value: preset.id, text: preset.label }));
  }
  const passiveNote = el("p", { class: "note" });
  // Symmetry planes: each mirrors the design variables before filtering. On
  // this cantilever the y plane is the one that matters (the load is uniform
  // across the face), and it halves the design variables.
  const symmetryInputs = [
    { axis: 0 as const, label: "x (mirror the length)" },
    { axis: 1 as const, label: "y (mirror the width)" },
    { axis: 2 as const, label: "z (mirror the height)" },
  ].map(({ axis, label }) => {
    const input = el("input", { type: "checkbox" });
    return { axis, input, label };
  });
  const symmetryGroup = el(
    "fieldset",
    { class: "fieldset" },
    el("legend", { text: "Symmetry planes" }),
    el(
      "div",
      { class: "check-row" },
      ...symmetryInputs.map(({ input, label }) =>
        el("label", { class: "check" }, input, el("span", { text: label })),
      ),
    ),
  );

  const runButton = el("button", {
    type: "button",
    class: "btn btn--primary",
    text: "Run optimization",
  });
  const downloadButton = el("button", {
    type: "button",
    class: "btn",
    text: "Download STL",
    disabled: true,
  });
  const cancelButton = el("button", {
    type: "button",
    class: "btn",
    text: "Cancel",
    disabled: true,
    title: "Stop the run at the end of the current design iteration",
  });
  const progress = el("span", { class: "pill pill--wait", text: "idle" });
  const log = el("div", { class: "runlog", "data-testid": "runlog" });
  const stats = el("dl", { class: "facts" });
  const error = el("p", { class: "callout callout--bad", hidden: true });

  let stl: Uint8Array | null = null;
  let lastRun: DesignRun | null = null;
  let running = false;
  let controller: AbortController | null = null;

  function setStat(name: string, value: string): void {
    const existing = stats.querySelector(`[data-stat="${name}"]`);
    if (existing) {
      existing.textContent = value;
      return;
    }
    stats.append(el("dt", { text: name }), el("dd", { "data-stat": name, text: value }));
  }

  function appendLog(text: string): void {
    const line = el("div", { class: "runlog-line", text });
    log.append(line);
    while (log.childElementCount > 6) log.firstElementChild?.remove();
  }

  function grayness(density: Float64Array): number {
    let gray = 0;
    for (const r of density) if (r > 0.1 && r < 0.9) gray++;
    return gray / density.length;
  }

  async function run(): Promise<DesignRun> {
    if (running) throw new Error("an optimization is already running");
    const spec = currentSpec();
    if (!device) {
      gridSelect.value = String(quickGridIndex(spec));
      if (Number(iterationsInput.value) > CPU_MAX_ITERATIONS) {
        iterationsInput.value = String(CPU_MAX_ITERATIONS);
      }
    }
    const grid = spec.grids[Number(gridSelect.value)]!;
    const volfrac = Math.max(0.05, Math.min(0.9, Number(volfracInput.value) || 0.3));
    // A problem can carry a mask of its own (the L-bracket's void quadrant). It
    // is not a user choice, and the problem builder has already reconciled it
    // with the volume target, so it replaces the preset rather than stacking.
    const problemMask = spec.mask?.(grid);
    const selectedPreset = passiveSelect.value as PassivePresetId;
    const passiveId: string = problemMask ? "problem" : selectedPreset;
    const passive = problemMask ?? passivePreset(selectedPreset, grid);
    if (passive && !problemMask) {
      // The mask is grid-dependent, so a preset that was feasible at one grid
      // can be infeasible at another (a whole layer is a bigger fraction of a
      // small grid). Check it against the target volume before doing any work.
      try {
        checkPassiveVolume(passive, volfrac);
      } catch (cause) {
        const message = cause instanceof Error ? cause.message : String(cause);
        error.textContent = `${message}. Raise the volume fraction or pick a smaller preset.`;
        error.hidden = false;
        throw new Error(message, { cause });
      }
    }
    if (device && capacity) {
      const fit = gridFit(grid.nx * grid.ny * grid.nz, capacity);
      if (!fit.fits) {
        const message =
          fit.reason === "buffer"
            ? `${grid.label} exceeds this device's single-buffer ceiling (${capacity.approxMaxElements.toLocaleString("en-US")} elements).`
            : fit.reason === "memory"
              ? `${grid.label} needs ${formatBytes(residentBytes(grid.nx * grid.ny * grid.nz))} resident, above the modelled memory floor.`
              : "This device did not report enough limits to size the grid.";
        error.textContent = message;
        error.hidden = false;
        throw new Error(message);
      }
    }
    const iterations = Math.max(
      1,
      Math.min(device ? 200 : CPU_MAX_ITERATIONS, Number(iterationsInput.value) || 72),
    );
    const projecting = projectInput.checked;
    const symmetry = symmetryInputs.filter(({ input }) => input.checked).map(({ axis }) => axis);

    running = true;
    runButton.disabled = true;
    cancelButton.disabled = false;
    downloadButton.disabled = true;
    controller = new AbortController();
    const signal = controller.signal;
    error.hidden = true;
    log.replaceChildren();
    progress.textContent = "starting…";
    progress.className = "pill pill--wait";

    logEvent("run:start", {
      path: device ? "gpu" : "cpu",
      problem: spec.id,
      grid: [grid.nx, grid.ny, grid.nz],
      iterations,
      volfrac,
      projection: projecting,
      passive: passiveId,
      symmetry,
    });

    try {
      const problem = spec.build(grid.nx, grid.ny, grid.nz, volfrac);
      const iterationsPerBeta = Math.max(1, Math.round(iterations / 6));
      const started = performance.now();
      const onIteration = (
        record: {
          iteration: number;
          compliance: number;
          volume: number;
          change: number;
          beta?: number;
        },
        cg: number,
      ): void => {
        progress.textContent = `iteration ${record.iteration} / ${iterations}`;
        appendLog(
          `#${record.iteration}  c=${record.compliance.toFixed(4)}  ` +
            `vol=${record.volume.toFixed(4)}  change=${record.change.toFixed(4)}` +
            (record.beta ? `  β=${record.beta}` : "") +
            `  CG=${cg}`,
        );
        setStat("compliance", record.compliance.toFixed(4));
        setStat("volume", record.volume.toFixed(4));
        setStat("CG iterations", String(cg));
      };

      let result: {
        density: Float64Array;
        compliance: number;
        volume: number;
        iterations: number;
        worstResidual: number;
      };
      if (device) {
        const operator = new GpuOperator(
          device,
          problem.mesh,
          hex8Ke(problem.h, problem.nu),
          problem.fixed,
          problem.Emin,
          problem.penal,
        );
        try {
          const gpu: GpuSimpResult = await optimizeGpu(device, operator, problem, iterations, {
            projection: projecting ? { iterationsPerBeta } : undefined,
            passive,
            symmetry: symmetry.length > 0 ? symmetry : undefined,
            // Jacobi CG at full contrast needs ~850 iterations at the gate grid;
            // 2000 keeps every solve honest rather than silently truncating it.
            cgMaxIterations: 2000,
            signal,
            onIteration,
          });
          result = gpu;
        } finally {
          // The operator owns GPU buffers; the app owns the operator.
          operator.destroy();
        }
      } else {
        progress.textContent = "running on the CPU fallback…";
        const cpu = optimize3d(problem, {
          maxIterations: iterations,
          projection: projecting ? { iterationsPerBeta } : undefined,
          passive,
          symmetry: symmetry.length > 0 ? symmetry : undefined,
          signal,
          onIteration: (record) => onIteration(record, 0),
        });
        result = {
          density: cpu.density,
          compliance: cpu.compliance,
          volume: cpu.volume,
          iterations: cpu.history.length,
          worstResidual: 0,
        };
      }
      const ms = performance.now() - started;

      const extracted = extractSurface(result.density, problem.grid, problem.h, 0.5, 0);
      const statsNow = meshStats(extracted);
      const problems = watertightProblems(extracted);
      stl = toBinaryStl(extracted);
      viewer.setMesh(extracted);
      downloadButton.disabled = false;

      const fieldVolume = result.density.reduce((a, b) => a + b, 0) * problem.h ** 3;
      const runResult: DesignRun = {
        problem: spec.id,
        grid: [grid.nx, grid.ny, grid.nz],
        iterations: result.iterations,
        compliance: result.compliance,
        volume: result.volume,
        grayness: grayness(result.density),
        ms,
        worstResidual: result.worstResidual,
        mesh: statsNow,
        meshProblems: problems,
        fieldVolume,
        surface: extracted,
        path: device ? "gpu" : "cpu",
      };
      lastRun = runResult;
      // The address bar follows the inputs that produced this design, so the
      // link in the bar is always shareable without a "copy link" button.
      const share = new URLSearchParams(permalink().slice(1));
      const next = new URLSearchParams(location.search);
      for (const key of ["problem", "grid", "iters", "volfrac", "proj", "passive", "sym"]) {
        next.delete(key);
      }
      for (const [key, value] of share) next.set(key, value);
      history.replaceState(null, "", `?${next.toString()}${location.hash}`);
      logEvent("run:done", {
        path: runResult.path,
        grid: runResult.grid,
        compliance: result.compliance,
        volume: result.volume,
        grayness: runResult.grayness,
        ms,
        worstResidual: result.worstResidual,
        triangles: statsNow.triangleCount,
        watertight: problems.length === 0,
      });

      setStat("compliance", result.compliance.toFixed(4));
      setStat("volume", result.volume.toFixed(4));
      setStat("grayness", `${(100 * runResult.grayness).toFixed(2)}%`);
      setStat("solver", device ? "WebGPU" : "CPU fallback (no WebGPU)");
      setStat("worst CG residual", device ? result.worstResidual.toExponential(2) : "n/a (f64)");
      setStat("wall time", `${(ms / 1000).toFixed(1)} s`);
      setStat("triangles", String(statsNow.triangleCount));
      setStat("watertight", problems.length === 0 ? "yes" : problems.join(", "));
      setStat("STL volume error", `${((statsNow.volume / fieldVolume - 1) * 100).toFixed(2)}%`);
      progress.textContent = `done in ${(ms / 1000).toFixed(1)} s`;
      progress.className = problems.length === 0 ? "pill pill--ok" : "pill pill--bad";
      appendLog(
        `${extracted.triangleCount} triangles, ` +
          `volume error ${((statsNow.volume / fieldVolume - 1) * 100).toFixed(2)}%, ` +
          `boundary edges ${statsNow.boundaryEdges}`,
      );
      return runResult;
    } catch (cause) {
      if (isAbort(cause)) {
        progress.textContent = "cancelled";
        progress.className = "pill pill--wait";
        appendLog("cancelled by user");
        logEvent("run:cancel", { path: device ? "gpu" : "cpu" });
        throw cause;
      }
      const message = cause instanceof Error ? cause.message : String(cause);
      const lost = cause instanceof Error && cause.name === "DeviceLostError";
      error.textContent = message;
      error.hidden = false;
      progress.textContent = lost ? "GPU lost" : "failed";
      progress.className = "pill pill--bad";
      logEvent("run:error", { path: device ? "gpu" : "cpu", message }, "error");
      throw cause;
    } finally {
      running = false;
      controller = null;
      runButton.disabled = false;
      cancelButton.disabled = true;
      // Readback buffers are pooled per byte size; drop them when the run ends
      // so repeated runs at different grids don't accumulate one per size.
      if (device) releaseReadbackPool(device);
    }
  }

  /** Voxel size in millimetres: the optimizer's `h = 1` times the chosen unit. */
  function voxelSizeMm(): { mm: number; unit: string; size: number } {
    const unit = unitSelect.value || "mm";
    const size = Math.max(0.01, Number(sizeInput.value) || 1);
    const perUnit = unit === "in" ? 25.4 : unit === "cm" ? 10 : 1;
    return { mm: size * perUnit, unit, size };
  }

  function download(): Uint8Array | null {
    if (!stl || !lastRun) return null;
    const { mm, unit, size } = voxelSizeMm();
    // Scale the geometry at export; the stored STL stays in voxel units so a
    // second download with a different unit is a re-scale of the same mesh.
    const bytes = mm === 1 ? stl : toBinaryStl(lastRun.surface, undefined, mm);
    const blob = new Blob([bytes as unknown as BlobPart], { type: "model/stl" });
    const url = URL.createObjectURL(blob);
    const [nx, ny, nz] = lastRun.grid;
    const anchor = el("a", {
      href: url,
      download: `neravox-cantilever-${nx}x${ny}x${nz}-${size}${unit}.stl`,
    });
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    logEvent("stl:download", {
      bytes: bytes.byteLength,
      triangles: lastRun.mesh.triangleCount,
      grid: lastRun.grid,
      path: lastRun.path,
      unit,
      voxelMm: mm,
    });
    return bytes;
  }

  function permalink(): string {
    const spec = currentSpec();
    const grid = spec.grids[Number(gridSelect.value)] ?? spec.grids[0]!;
    return encodeInputs({
      problem: spec.id,
      grid,
      iters: Number(iterationsInput.value) || 72,
      volfrac: Number(volfracInput.value) || spec.defaultVolfrac,
      proj: projectInput.checked,
      passive: passiveSelect.value,
      symmetry: symmetryInputs.filter(({ input }) => input.checked).map(({ axis }) => axis),
    });
  }

  function applyPermalink(params: URLSearchParams): void {
    const decoded = decodeInputs(params);
    if (decoded.problem && PROBLEMS.some((p) => p.id === decoded.problem)) {
      problemSelect.value = decoded.problem;
    }
    const spec = currentSpec();
    volfracInput.value = String(spec.defaultVolfrac);
    rebuildGrids();
    if (decoded.grid) {
      const index = spec.grids.findIndex(
        (g) => g.nx === decoded.grid!.nx && g.ny === decoded.grid!.ny && g.nz === decoded.grid!.nz,
      );
      if (index >= 0) gridSelect.value = String(index);
    }
    if (decoded.iters !== undefined) iterationsInput.value = String(decoded.iters);
    if (decoded.volfrac !== undefined) volfracInput.value = String(decoded.volfrac);
    if (decoded.proj !== undefined) projectInput.checked = decoded.proj;
    if (decoded.passive !== undefined && PASSIVE_PRESETS.some((p) => p.id === decoded.passive)) {
      passiveSelect.value = decoded.passive;
    }
    if (decoded.symmetry !== undefined) {
      for (const { axis, input } of symmetryInputs) input.checked = decoded.symmetry.includes(axis);
    }
    refreshPassiveNote();
  }

  /** Describes the current problem and preset against the current grid and target. */
  function refreshPassiveNote(): void {
    const spec = currentSpec();
    const grid = spec.grids[Number(gridSelect.value)] ?? spec.grids[0]!;
    problemNote.textContent = spec.volumeNote
      ? `${spec.note} Volume fraction is ${spec.volumeNote}.`
      : spec.note;
    // A problem's own mask replaces the preset: show what it forces and disable
    // the preset selector so the two cannot be stacked by accident.
    const problemMask = spec.mask?.(grid);
    passiveSelect.disabled = problemMask !== undefined;
    const preset = problemMask
      ? undefined
      : (PASSIVE_PRESETS.find((p) => p.id === passiveSelect.value) ?? PASSIVE_PRESETS[0]!);
    const mask = problemMask ?? passivePreset(preset!.id, grid);
    const { solid, void: empty } = presetFractions(mask);
    if (problemMask) {
      const pct = (v: number): string => `${(100 * v).toFixed(1)}%`;
      passiveNote.textContent =
        `This problem prescribes ${pct(empty)} of the grid void (its own geometry); ` +
        `the preset selector is off.`;
      return;
    }
    if (preset!.id === "none") {
      passiveNote.textContent = preset!.description;
      return;
    }
    const volfrac = Math.max(0.05, Math.min(0.9, Number(volfracInput.value) || 0.3));
    const pct = (v: number): string => `${(100 * v).toFixed(1)}%`;
    const fits = solid <= volfrac + 1e-12 && empty <= 1 - volfrac + 1e-12;
    passiveNote.textContent =
      `${preset!.description} Forces ${pct(solid)} solid, ${pct(empty)} void of the grid` +
      (fits
        ? `; within the ${pct(volfrac)} volume budget.`
        : `; incompatible with the ${pct(volfrac)} volume budget — the run will refuse.`);
  }
  problemSelect.addEventListener("change", () => {
    const spec = currentSpec();
    volfracInput.value = String(spec.defaultVolfrac);
    rebuildGrids();
    refreshPassiveNote();
  });
  gridSelect.addEventListener("change", refreshPassiveNote);
  volfracInput.addEventListener("input", refreshPassiveNote);
  passiveSelect.addEventListener("change", refreshPassiveNote);
  rebuildGrids();
  refreshPassiveNote();

  runButton.addEventListener("click", () => {
    void run().catch(() => undefined);
  });
  cancelButton.addEventListener("click", () => {
    if (!controller) return;
    controller.abort();
    cancelButton.disabled = true;
    progress.textContent = "cancelling…";
  });
  downloadButton.addEventListener("click", () => download());

  const element = el(
    "section",
    { class: "card" },
    el("div", { class: "card-head" }, el("h2", { text: "Design space" }), progress),
    el(
      "div",
      { class: "design" },
      el(
        "div",
        { class: "design-view" },
        viewer.element,
        el("p", {
          class: "muted viewer-hint",
          text: "drag or arrow keys to orbit · scroll or +/- to zoom",
        }),
      ),
      el(
        "div",
        { class: "design-controls" },
        el("label", { class: "field" }, el("span", { text: "Problem" }), problemSelect),
        problemNote,
        el("label", { class: "field" }, el("span", { text: "Grid" }), gridSelect),
        el("label", { class: "field" }, el("span", { text: "Design iterations" }), iterationsInput),
        el("label", { class: "field" }, el("span", { text: "Volume fraction" }), volfracInput),
        el("label", { class: "field" }, el("span", { text: "Passive region" }), passiveSelect),
        passiveNote,
        symmetryGroup,
        el(
          "label",
          { class: "check" },
          projectInput,
          el("span", { text: "Heaviside projection (β 1 → 32)" }),
        ),
        el(
          "div",
          { class: "field-row" },
          el("label", { class: "field" }, el("span", { text: "Voxel size" }), sizeInput),
          el("label", { class: "field" }, el("span", { text: "Unit" }), unitSelect),
        ),
        el("p", {
          class: "note",
          text: device
            ? "Cantilever clamped at x = 0, loaded at x = L. The objective is compliance; the constraint is volume."
            : "WebGPU is unavailable, so this build runs the CPU fallback: 16 × 8 × 8, up to 36 design iterations. The tab will be unresponsive while it solves.",
        }),
        el("div", { class: "actions" }, runButton, cancelButton, downloadButton),
        stats,
        error,
        log,
      ),
    ),
  );

  return {
    element,
    get lastRun() {
      return lastRun;
    },
    run,
    download,
    permalink,
    applyPermalink,
  };
}
