/**
 * The 2D mesh in the reference ordering:
 *
 *   node N = j + (nely+1)*(i-1),  i = 1..nelx+1, j = 1..nely+1
 *   ux(N) = 2N-1,  uy(N) = 2N       (1-based DOFs)
 *   element e = (i-1)*nely + j,     i = 1..nelx, j = 1..nely
 *
 * This is NOT `src/core/grid.ts` (which is x-fastest for 3D). The two orderings
 * must never be mixed. `edofMat` follows the published listing exactly:
 *
 *   edofVec + [0 1  2*nely+[2 3 0 1]  -2 -1]
 *
 * which gives local nodes (i,j+1), (i+1,j+1), (i+1,j), (i,j). With j increasing
 * downward those map to the natural signs (-1,-1), (1,-1), (1,1), (-1,1) used
 * by `quad4Ke`.
 */

export interface Problem2D {
  readonly name: string;
  readonly nelx: number;
  readonly nely: number;
  readonly nElem: number;
  readonly nDof: number;
  readonly volfrac: number;
  readonly penal: number;
  readonly rmin: number;
  readonly ft: 1 | 2;
  readonly Emin: number;
  readonly nu: number;
  /** nElem * 8, zero-based DOFs, local order as above. */
  readonly edof: Int32Array;
  /** nDof, 1 for fixed. */
  readonly fixed: Uint8Array;
  /** nDof, external load vector. */
  readonly loads: Float64Array;
}

const EDOF_OFFSETS = (nely: number): number[] => [
  0,
  1,
  2 * nely + 2,
  2 * nely + 3,
  2 * nely,
  2 * nely + 1,
  -2,
  -1,
];

interface BaseParams {
  nelx: number;
  nely: number;
  volfrac: number;
  penal: number;
  rmin: number;
  ft: 1 | 2;
  Emin?: number;
  nu?: number;
}

function makeProblem(
  name: string,
  p: BaseParams,
  supports: (n: (i: number, j: number) => number) => Uint8Array,
  loads: (n: (i: number, j: number) => number) => Float64Array,
): Problem2D {
  const { nelx, nely } = p;
  const nElem = nelx * nely;
  const nDof = 2 * (nelx + 1) * (nely + 1);
  const node = (i: number, j: number): number => j + (nely + 1) * (i - 1); // 1-based
  const offsets = EDOF_OFFSETS(nely);
  const edof = new Int32Array(nElem * 8);

  for (let i = 1; i <= nelx; i++) {
    for (let j = 1; j <= nely; j++) {
      const e = (i - 1) * nely + j - 1; // zero-based element
      const base = 2 * node(i, j) + 1; // 1-based DOF
      for (let a = 0; a < 8; a++) edof[e * 8 + a] = base + offsets[a]! - 1;
    }
  }

  return {
    name,
    nelx,
    nely,
    nElem,
    nDof,
    volfrac: p.volfrac,
    penal: p.penal,
    rmin: p.rmin,
    ft: p.ft,
    Emin: p.Emin ?? 1e-9,
    nu: p.nu ?? 0.3,
    edof,
    fixed: supports(node),
    loads: loads(node),
  };
}

/** The only problem the reference listing actually defines. */
export function mbb(p: { ft: 1 | 2 }): Problem2D {
  const params = { nelx: 60, nely: 20, volfrac: 0.5, penal: 3, rmin: 2.4, ft: p.ft };
  return makeProblem(
    p.ft === 2 ? "mbb-ft2" : "mbb-ft1",
    params,
    (node) => {
      const fixed = new Uint8Array(2 * (params.nelx + 1) * (params.nely + 1));
      // Odd 1-based DOFs of the first column: ux of nodes 1..nely+1.
      for (let j = 1; j <= params.nely + 1; j++) fixed[2 * node(1, j) - 2] = 1;
      // Plus the last node's y DOF (1-based 2*(nelx+1)*(nely+1)).
      fixed[2 * (params.nelx + 1) * (params.nely + 1) - 1] = 1;
      return fixed;
    },
    () => {
      const loads = new Float64Array(2 * (params.nelx + 1) * (params.nely + 1));
      loads[1] = -1; // DOF 2 (uy of node 1)
      return loads;
    },
  );
}

/** Our own problem: no published reference, internal consistency only. */
export function cantilever(): Problem2D {
  const params = { nelx: 60, nely: 30, volfrac: 0.4, penal: 3, rmin: 1.5, ft: 2 as const };
  return makeProblem(
    "cantilever-ft2",
    params,
    (node) => {
      const fixed = new Uint8Array(2 * (params.nelx + 1) * (params.nely + 1));
      for (let j = 1; j <= params.nely + 1; j++) {
        const n = node(1, j);
        fixed[2 * n - 2] = 1;
        fixed[2 * n - 1] = 1;
      }
      return fixed;
    },
    (node) => {
      const loads = new Float64Array(2 * (params.nelx + 1) * (params.nely + 1));
      for (const j of [params.nely / 2, params.nely / 2 + 1]) {
        loads[2 * node(params.nelx + 1, j) - 1] = -0.5;
      }
      return loads;
    },
  );
}
