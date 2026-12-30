/**
 * Shareable links: the app's inputs as a query string.
 *
 * Encoding and decoding are pure so they can be tested without a DOM and so the
 * shape of a link is one documented thing rather than string-building scattered
 * through the UI. Keys are short and stable:
 *
 *   problem  registry id (cantilever, bridge, l-bracket, ...)
 *   grid     `NxNxN` element counts
 *   iters    design iterations, 1..200
 *   volfrac  volume target, clamped to the input's 0.05..0.9
 *   proj     1 or 0 (Heaviside continuation)
 *   passive  preset id
 *   sym      comma-separated mirror axes (0=x, 1=y, 2=z)
 *
 * Decoding is deliberately forgiving: an unknown problem, a grid the problem
 * does not register, a NaN iteration count or an unknown preset is dropped and
 * the caller keeps its default. A link never makes the app fail to boot.
 */

export interface AppInputs {
  problem: string;
  grid: { nx: number; ny: number; nz: number };
  iters: number;
  volfrac: number;
  proj: boolean;
  passive: string;
  symmetry: readonly number[];
}

export interface PartialInputs {
  problem?: string;
  grid?: { nx: number; ny: number; nz: number };
  iters?: number;
  volfrac?: number;
  proj?: boolean;
  passive?: string;
  symmetry?: readonly number[];
}

export function encodeInputs(inputs: AppInputs): string {
  const params = new URLSearchParams();
  params.set("problem", inputs.problem);
  params.set("grid", `${inputs.grid.nx}x${inputs.grid.ny}x${inputs.grid.nz}`);
  params.set("iters", String(inputs.iters));
  params.set("volfrac", String(inputs.volfrac));
  params.set("proj", inputs.proj ? "1" : "0");
  params.set("passive", inputs.passive);
  // Always present, so an empty value decodes as "no planes" rather than
  // "unspecified" (which would leave whatever the previous link set).
  params.set("sym", inputs.symmetry.join(","));
  return `?${params.toString()}`;
}

function parseGrid(text: string | null): { nx: number; ny: number; nz: number } | undefined {
  if (!text) return undefined;
  const match = /^(\d+)x(\d+)x(\d+)$/.exec(text);
  if (!match) return undefined;
  const [nx, ny, nz] = [Number(match[1]), Number(match[2]), Number(match[3])];
  if (nx < 1 || ny < 1 || nz < 1) return undefined;
  return { nx, ny, nz };
}

export function decodeInputs(params: URLSearchParams): PartialInputs {
  const out: PartialInputs = {};

  const problem = params.get("problem");
  if (problem) out.problem = problem;

  const grid = parseGrid(params.get("grid"));
  if (grid) out.grid = grid;

  const iters = Number(params.get("iters"));
  if (Number.isFinite(iters) && iters > 0) {
    out.iters = Math.min(200, Math.max(1, Math.round(iters)));
  }

  const volfrac = Number(params.get("volfrac"));
  if (Number.isFinite(volfrac) && volfrac > 0) {
    out.volfrac = Math.max(0.05, Math.min(0.9, volfrac));
  }

  const proj = params.get("proj");
  if (proj === "0" || proj === "1") out.proj = proj === "1";

  const passive = params.get("passive");
  if (passive) out.passive = passive;

  const sym = params.get("sym");
  // A missing `sym` means "the link did not specify planes" (leave the
  // checkboxes alone); an empty or all-invalid `sym` means "no planes".
  if (sym !== null) {
    const axes = new Set<number>();
    for (const part of sym.split(",")) {
      if (part === "") continue;
      const axis = Number(part);
      if (axis === 0 || axis === 1 || axis === 2) axes.add(axis);
    }
    out.symmetry = [...axes].sort();
  }

  return out;
}
