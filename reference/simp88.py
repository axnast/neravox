#!/usr/bin/env python3
"""
Layer L1: faithful Python implementation of the pinned 88-line SIMP code.

This is an independent implementation used to generate golden trajectories for
the TypeScript solver. See NOTICE for attribution and manifest.json for the
pinned listing and parameters. It is NOT part of the shipped application.
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import json
import math
from pathlib import Path

import numpy as np
from scipy.sparse import coo_matrix
from scipy.sparse.linalg import spsolve

E0 = 1.0
NU = 0.3
MOVE = 0.2
BISECTION_REL_TOL = 1e-3
CONVERGENCE_CHANGE = 0.01
MAX_BISECTIONS = 200
DEFAULT_MAX_ITERATIONS = 400

A11 = np.array([[12, 3, -6, -3], [3, 12, 3, 0], [-6, 3, 12, -3], [-3, 0, -3, 12]], float)
A12 = np.array([[-6, -3, 0, 3], [-3, -6, -3, -6], [0, -3, -6, 3], [3, -6, 3, -6]], float)
B11 = np.array([[-4, 3, -2, 9], [3, -4, -9, 4], [-2, -9, -4, -3], [9, 4, -3, -4]], float)
B12 = np.array([[2, -3, 4, -9], [-3, 2, 9, -2], [4, 9, 2, 3], [-9, -2, 3, 2]], float)

S = 1.0 / (1.0 - NU**2) / 24.0
BLOCK1 = np.block([[A11, A12], [A12.T, A11]])
BLOCK2 = np.block([[B11, B12], [B12.T, B11]])
KE = S * (BLOCK1 + NU * BLOCK2)
KE_FLAT = KE.ravel()


def build_mesh(nelx: int, nely: int, kind: str) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    n_elem = nelx * nely
    n_dof = 2 * (nely + 1) * (nelx + 1)
    offsets = np.array([0, 1, 2 * nely + 2, 2 * nely + 3, 2 * nely, 2 * nely + 1, -2, -1])

    edof = np.empty((n_elem, 8), dtype=np.int64)
    for i in range(1, nelx + 1):
        for j in range(1, nely + 1):
            e = (i - 1) * nely + j - 1
            node = j + (nely + 1) * (i - 1)
            edof[e] = 2 * node + 1 + offsets - 1

    fixed = np.zeros(n_dof, dtype=bool)
    loads = np.zeros(n_dof)

    if kind == "mbb":
        for j in range(1, nely + 2):
            fixed[2 * j - 2] = True
        fixed[2 * (nely + 1) * (nelx + 1) - 1] = True
        loads[1] = -1.0
    elif kind == "cantilever":
        for j in range(1, nely + 2):
            node = j
            fixed[2 * node - 2] = True
            fixed[2 * node - 1] = True
        for j in (nely // 2, nely // 2 + 1):
            node = j + (nely + 1) * nelx
            loads[2 * node - 1] = -0.5
    else:
        raise ValueError(kind)

    return edof, fixed, loads


def build_filter(nelx: int, nely: int, rmin: float) -> tuple[coo_matrix, np.ndarray]:
    n_elem = nelx * nely
    c = math.ceil(rmin) - 1
    i_h, j_h, s_h = [], [], []
    for i1 in range(1, nelx + 1):
        for j1 in range(1, nely + 1):
            e1 = (i1 - 1) * nely + j1 - 1
            for i2 in range(max(i1 - c, 1), min(i1 + c, nelx) + 1):
                for j2 in range(max(j1 - c, 1), min(j1 + c, nely) + 1):
                    e2 = (i2 - 1) * nely + j2 - 1
                    w = max(0.0, rmin - math.sqrt((i1 - i2) ** 2 + (j1 - j2) ** 2))
                    if w > 0:
                        i_h.append(e1)
                        j_h.append(e2)
                        s_h.append(w)
    H = coo_matrix((s_h, (i_h, j_h)), shape=(n_elem, n_elem)).tocsr()
    hs = np.asarray(H.sum(axis=1)).ravel()
    return H, hs


def solve(params: dict, max_iterations: int = DEFAULT_MAX_ITERATIONS) -> dict:
    nelx, nely = params["nelx"], params["nely"]
    volfrac, penal, rmin = params["volfrac"], params["penal"], params["rmin"]
    ft, emin = params["ft"], params["Emin"]
    n_elem = nelx * nely

    edof, fixed, loads = build_mesh(nelx, nely, "cantilever" if params["role"].startswith("internal") else "mbb")
    free = np.flatnonzero(~fixed)
    H, hs = build_filter(nelx, nely, rmin)

    rows = np.repeat(edof, 8, axis=1).ravel()
    cols = np.tile(edof, (1, 8)).ravel()

    x = np.full(n_elem, volfrac)
    xphys = x.copy()
    series = []
    snapshots = {}
    loop = 0
    change = 1.0
    snap_at = {1, 10, 50, 100, max_iterations}

    while change > CONVERGENCE_CHANGE and loop < max_iterations:
        loop += 1
        factor = emin + xphys**penal * (E0 - emin)
        values = (factor[:, None] * KE_FLAT[None, :]).ravel()
        K = coo_matrix((values, (rows, cols)), shape=(len(loads), len(loads))).tocsr()
        K = (K + K.T) / 2.0
        u = np.zeros(len(loads))
        u[free] = spsolve(K[free][:, free], loads[free])

        ce = np.sum((u[edof] @ KE) * u[edof], axis=1)
        c = float(np.sum(factor * ce))
        dc = -penal * (E0 - emin) * xphys ** (penal - 1) * ce
        dv = np.ones(n_elem)

        if ft == 1:
            dc = H @ (x * dc) / hs / np.maximum(1e-3, x)
        else:
            dc = H @ (dc / hs)
            dv = H @ (dv / hs)

        l1, l2 = 0.0, 1e9
        bisections = 0
        lmid = 0.0
        while bisections < MAX_BISECTIONS and (l2 - l1) / (l1 + l2) > BISECTION_REL_TOL:
            lmid = 0.5 * (l2 + l1)
            candidate = x * np.sqrt(-dc / dv / lmid)
            xnew = np.maximum(0, np.maximum(x - MOVE, np.minimum(1, np.minimum(x + MOVE, candidate))))
            xphys_new = xnew if ft == 1 else (H @ xnew) / hs
            if np.sum(xphys_new) > volfrac * nelx * nely:
                l1 = lmid
            else:
                l2 = lmid
            bisections += 1

        change = float(np.max(np.abs(xnew - x)))
        x, xphys = xnew, xphys_new
        volume = float(np.mean(xphys))
        series.append(
            {
                "iteration": loop,
                "compliance": c,
                "volume": volume,
                "change": change,
                "lambda": float(lmid),
                "bisections": bisections,
            }
        )
        if loop in snap_at:
            snapshots[str(loop)] = base64.b64encode(xphys.tobytes()).decode("ascii")

    final_bytes = xphys.tobytes()
    snapshots["final"] = base64.b64encode(final_bytes).decode("ascii")
    return {
        "tool": "neravox",
        "schema": 1,
        "kind": "trajectory",
        "problem": params.get("name", "unknown"),
        "params": {k: params[k] for k in ("nelx", "nely", "volfrac", "penal", "rmin", "ft", "Emin", "nu") if k in params},
        "producer": {"impl": "simp88.py", "numpy": np.__version__, "scipy": __import__("scipy").__version__},
        "iterations": len(series),
        "series": series,
        "snapshots": snapshots,
        "sha256": {"finalDensity": hashlib.sha256(final_bytes).hexdigest()},
        "finalDensity": base64.b64encode(final_bytes).decode("ascii"),
    }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--all", action="store_true")
    parser.add_argument("--problem", default="mbb-ft2")
    parser.add_argument("--iterations", type=int, default=DEFAULT_MAX_ITERATIONS)
    parser.add_argument("--out", default=None)
    args = parser.parse_args()

    root = Path(__file__).resolve().parent.parent
    manifest = json.loads((root / "reference" / "manifest.json").read_text())
    out_dir = root / "tests" / "golden"
    out_dir.mkdir(parents=True, exist_ok=True)

    names = list(manifest["problems"]) if args.all else [args.problem]
    for name in names:
        params = dict(manifest["problems"][name])
        params["name"] = name
        result = solve(params, args.iterations)
        out = Path(args.out) if args.out else out_dir / f"{name}.json"
        out.write_text(json.dumps(result, indent=2) + "\n")
        last = result["series"][-1]
        print(
            f"{name}: {result['iterations']} iters, c={last['compliance']:.6f}, "
            f"vol={last['volume']:.6f}, change={last['change']:.5f} -> {out}"
        )


if __name__ == "__main__":
    main()
