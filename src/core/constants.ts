/** Pinned constants. The 2D reference problem deliberately overrides `E_MIN`. */

export const E0 = 1;
export const NU = 0.3;
export const PENAL = 3;

/** 3D default. The 88-line reference uses 1e-9; see `problem2d.ts`. */
export const E_MIN = 1e-6;

export const MOVE_LIMIT = 0.2;
export const BISECTION_REL_TOL = 1e-3;
export const CONVERGENCE_CHANGE = 0.01;
export const MAX_BISECTIONS = 200;
export const DEFAULT_MAX_ITERATIONS = 400;
