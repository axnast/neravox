# Method

What Neravox computes, in the order the code computes it. This is the normative
description: when the implementation and this document disagree, one of them is a
bug. Constants are pinned in the table at the end and repeated as named exports in
`src/core/constants.ts`.

Notation: `n_e` is the element count, `n_dof` the number of displacement DOFs,
`x` the design variables, `u` nodal displacements, `f` the load vector.

---

## 1. Problem

```
minimise    c(x) = fᵀ u
subject to  K(x) u = f
            Σ_e v_e x_e ≤ V* Σ_e v_e          (volume budget)
            0 ≤ x_e ≤ 1
```

`v_e` is the element volume, uniform for a voxel grid. `c` is compliance: the
smaller it is, the stiffer the structure.

With multiple load cases the objective is `c = Σ_k w_k f_kᵀ u_k`; each case is
solved separately and the sensitivities add. v1 exposes one case through the UI
but the data model carries a list.

## 2. Discretization

A regular voxel grid of `nx × ny × nz` hex8 elements, node lattice
`(nx+1)(ny+1)(nz+1)`, both indexed x-fastest (`src/core/grid.ts`). Each element is a
cube of side `h` with 8 nodes × 3 DOFs = 24 local DOFs.

DOFs are stored node-major: `u[3·node + c]` for `c ∈ {x, y, z}`. This is the layout
every kernel assumes; changing it invalidates every golden file.

## 3. Element stiffness

Isotropic elasticity with `E = 1`, `ν = 0.3`. Two-point Gauss quadrature per axis
(8 points at `±1/√3`, weights 1):

```
k_e⁰ = Σ_{q=1..8} Bᵀ(q) D B(q) det J(q) w_q ,   det J = h³ / 8
```

`B` is 6×24 and uses **engineering** shear strains (`γ_xy = ∂u/∂y + ∂v/∂x`), so `D`
is the standard 3×3-blocked isotropic matrix built for engineering shear. Shape
derivatives scale as `∂N/∂x = (2/h) ∂N/∂ξ`.

Consequence that matters later: for a cube, `k` scales linearly with side length,

```
k_e(h) = h · k_e(1)
```

so a coarse element at `2h` has stiffness `2 · k_e(1)`. Getting this wrong produces
a multigrid that looks like it works at one resolution and diverges at another; it
has its own unit test.

### Matrix-free operator

The global `K` is never assembled. For every element:

```
y[gather_e] += E_e · k_e⁰ · u[gather_e] ,    E_e = E_min + x_e^p (1 − E_min)
```

On the CPU this is a plain scatter loop. On the GPU the shipped operator is a
**gather form in two dispatches**: the first writes per-element partial vectors
into a `partial[e][24]` buffer, the second visits each node, sums its (at most
eight) incident element contributions from an incident-element table, and applies
the fixed-DOF mask (`y[d] = u[d]`). Deterministic - a fixed summation order, no
atomics. The earlier eight-parity scatter (one dispatch per `(i&1, j&1, k&1)`
class) reached only ~12× at 32³ and is superseded; see D12 in `docs/DESIGN.md`.

## 4. Boundary conditions

Fixed DOFs are handled by masking, not by removing them from the vector:

```
(K u)[d] = u[d]   for fixed d,  b[d] = 0
(K u)[d] = Σ_e E_e (k_e u_e)[d]   otherwise
```

The fixed block is an identity, so the system stays symmetric positive definite and
CG is unaffected. The cost is a few percent of wasted work at typical support
fractions, which is worth the simplicity in the gathers. Any nonzero prescribed
displacement would need a lift step; v1 supports zero displacement only.

## 5. Linear solver

Preconditioned conjugate gradients, standard `M⁻¹`-on-residual form, starting from
`u₀ = 0`:

```
r₀ = b ,  z₀ = M⁻¹r₀ ,  p₀ = z₀ ,  ρ₀ = r₀ᵀz₀
for i = 0,1,2,…:
    q  = K pᵢ
    α  = ρᵢ / (pᵢᵀ q)
    u += α pᵢ
    r -= α q
    if ‖r‖/‖b‖ < tol: stop
    z  = M⁻¹ r
    ρ⁽ⁱ⁺¹⁾ = rᵀz
    β  = ρ⁽ⁱ⁺¹⁾ / ρᵢ
    p  = z + β pᵢ
```

The recursive residual is a running subtraction and drifts. Every 25 iterations the
true residual `b − K u` is recomputed and substituted. **The returned
`PcgResult.residual` and `converged` always come from a final true-residual
measurement**; the `onIteration` callback, by contrast, receives the recursive
residual on most iterations and the true residual only at the refresh interval,
so intermediate callback values are estimates. A solver that reports a residual
it did not measure is the most common way to pass a convergence gate while being
wrong. `converged` is recomputed from final `‖b−Kx‖/‖b‖ < tol`, not inherited
from recursive-residual stopping. This is standard `M⁻¹`-on-residual PCG, not
`K M⁻¹` right-preconditioned PCG; `z=M⁻¹r`.

### Preconditioners

**Jacobi** (`M = diag(K)`). The diagonal is linear in the element densities, so it
is recomputed once per design iteration by a single scatter pass and treated as
constant inside a CG solve. This is the milestone-2 default.

**Geometric multigrid.** Levels coarsen 2:1 in elements down to `2³`. For the
matrix-free `MultigridHierarchy`, `nx`, `ny`, `nz` must each be a power of two
and at least `2`; incompatible odd/small grids are rejected explicitly rather
than coarsened incorrectly. Use Jacobi-PCG otherwise. Let
`P` be trilinear prolongation and `R` the transpose-scaled restriction
`R = Pᵀ/8` (three dimensions; `P` has eight children per coarse node; `P = 8 Rᵀ`).
`P` preserves constants on the fine grid (`P·1_c = 1_f`), but **`R·P` is not
generally `I`** for trilinear interpolation; `R·1_f` is not generally `1_c` (so
`R·P·1_c = R·1_f ≠ 1_c`). Scaled-adjoint identity: `⟨Pc,f⟩ = 8⟨c,Rf⟩`. Constant `1/8`
scaling cancels in V-cycle. **Coarse operators are matrix-free Galerkin operators**
`A_c = R A_f P` (equivalently `A_c = Pᵀ A_f P / 8`), applied as `P → A_f → R`; not rediscretised coarse
hex meshes. The rediscretised coarse hex operator still exists only to provide
an approximate diagonal for smoothing, with density restricted first; its `1/8^l`
scaling is not the coarse operator. Coarsest level is solved directly with dense
`f64 LDLᵀ`. Density on coarse levels is restricted from children, then the
Galerkin operator/diagonal is updated.

**Smoother.** V(2,2): two pre- and two post-smoothing passes. Shipped default is
**Chebyshev-4** (`chebyshev=4`, Chebyshev-Richardson damped smoother): four
Richardson steps per pass with weights `1/θᵢ` at the Chebyshev nodes
`θᵢ ∈ [λmin, λmax]`, `λmin = λmax/10`, from a per-level power estimate of
`λmax(D⁻¹K)`. The estimate runs **60 power iterations with a 5% margin**: power
iteration approaches `λmax` from below, and an underestimate makes the polynomial
amplify the modes above its interval (measured: the 64³ V-cycle diverged at
3.14/cycle with the old 20-step estimate, 0.155 with the margin). `omegaScale=1.6`
applies only to the Jacobi fallback: with `chebyshev=0`,
`ω = omegaScale / λmax` (not fixed `ω=2/3`). `SMOOTHER_W=2/3` exists for
compatibility but the shipped smoother uses the measured `λmax`. Fixed Chebyshev
weights are linear, so the cycle is deterministic and standard PCG is used. The
smoother is a polynomial in `D⁻¹K`, so it is self-adjoint; `apply` zeroes fixed
entries before the cycle and restores the identity rows after it, which makes
the V-cycle symmetric to round-off on the whole space (measured 2026-12-31,
`tests/unit/multigrid/symmetry.test.ts`; the 0.2.0 asymmetry was a probe with
non-zero fixed DOFs). Flexible CG is not used. Default cycle is V; optional W
exists.

`M⁻¹` is one V-cycle. Measured M4 results after the 2026-12-06 spectral fix:
`ρ=0.1534` at `32³` and `ρ=0.1558` at `128³` uniform (gates `≤0.20`/`≤0.25`, both
pass; factors within 1.6%); `ρ=0.4571` at `16³` and `ρ=0.2446` at `32³` for high
contrast with corrected density restriction and `coarseIters=40`; PCG-MG
`16→17` iterations at `32³→128³` (growth `1.0625`, pass), `17` vs `971` Jacobi
at `64³` (`solRel=1.528e-7`). See `docs/RESULTS.md`. The app itself still uses GPU Jacobi-PCG;
multigrid is a separate CPU preconditioner.

## 6. Optimization

**SIMP.** `E_e = E_min + x_e^p (1 − E_min)` with `E_min = 1e-6`, `p = 3`.
Sensitivity:

```
∂c/∂x_e = −p x_e^{p−1} (1 − E_min) u_eᵀ k_e⁰ u_e
```

**Density filter.** Cone kernel on element centroids:

```
x̃ᵢ = Σⱼ wᵢⱼ xⱼ / Σⱼ wᵢⱼ ,    wᵢⱼ = max(0, r_min − ‖cᵢ − cⱼ‖₂)
```

The 3D stencil at `r_min = 1.5h` is a `3³` window with **19 nonzero taps**: the
eight cube corners are at distance `√3 > 1.5` and get zero weight. The Euclidean
kernel is not separable; do not substitute a tensor-product kernel, which changes
the result and invalidates the 2D anchor. Backward pass:

```
∂c/∂xⱼ = Σᵢ (∂c/∂x̃ᵢ) · wᵢⱼ / Σₖ wᵢₖ
```

**Heaviside projection** (η = 0.5):

```
x̄ = (tanh(βη) + tanh(β(x̃ − η))) / (tanh(βη) + tanh(β(1 − η)))
∂x̄/∂x̃ = β (1 − tanh²(β(x̃ − η))) / (tanh(βη) + tanh(β(1 − η)))
```

β rises 1 → 2 → 4 → 8 → 16 → 32, doubling every `iterationsPerBeta` design
iterations. There is no change-triggered step: the schedule is a pure function of
the iteration number (`betaAt(iteration, betas, iterationsPerBeta)`), so a run is
reproducible from its inputs alone. (An earlier draft of this section described a
`max|x̃ − x̃_prev| < 0.01` trigger; the code never implemented one.) The chain is
`∂c/∂x = Wᵀ (∂c/∂x̄ ⊙ ∂x̄/∂x̃)`.

**Optimality criteria.**

```
B_e = p x_e^{p−1} (1 − E_min) u_eᵀ k_e⁰ u_e / λ
x_e ← clamp(x_e · B_e^{1/2}, max(0, x_e − 0.2), min(1, x_e + 0.2))
```

λ is found by bisection on `λ ∈ [0, 1e9]` (the reference's interval) until the
relative λ width is `1e-3`. That leaves a volume error of roughly `5e-4·V` (the
derivation is in milestone 1's G1.3); callers needing tighter volume pass
`volumeTolerance` (M5/M6 use `1e-4`, G5.2 `1e-6`). The move limit is 0.2 and the
damping exponent is 1/2.

**Passive regions** are re-clamped after every update (0 or 1, bit-exact). The
filter still sees them, which is the standard formulation and keeps the projection
well behaved at the boundary.

The 2D reference pins a different variant: the six-argument `top88` listing has a
fixed `p = 3`, `E_min = 1e-9`, no Heaviside projection and no continuation, and a
filter-mode switch (`ft = 1` sensitivity filter, `ft = 2` density filter). Its
`E_min` is a property of that problem, not a change to the 3D default.

## 7. Precision

Everything device-resident is `Float32Array`; the CPU reference path is
`Float64Array`. WebGPU has no `f64`.

Risks and the plan, in escalation order:

1. Raise void stiffness (`E_min = 1e-6`) to keep the contrast inside what f32 can
   resolve. This is v1's setting.
2. Recompute the true residual every 25 iterations (above).
3. If CG stalls above 1e-5 relative residual at high contrast, add compensated
   (double-float) accumulation to the two dot products only. They are ~1/500 of the
   flops, so this is nearly free, and it is the single highest-leverage precision
   fix available. *(Shipped in 0.3.0: Neumaier running compensation in the dot
   kernels plus Knuth two-sum in the cross-workgroup merge. On a 2²⁰-term sum whose
   naive f32 accumulator stalls at ~512, the compensated dot lands at 4.7e-8
   relative. `GpuPcg` also now returns the best iterate by true residual, so
   iterations past the f32 floor cannot make the answer worse.)*
4. Defect correction (f32 V-cycle, f64-emulated residual correction) only if 3
   fails. This drags in a second solver path and is the last resort.

The gate that actually decides this is G4.2 (multigrid convergence at contrast), not
the GPU-vs-CPU parity gate: the coarse-grid correction is where f32 noise gets
amplified.

## 8. Export

Element densities are sampled at element centres and padded with void outside the
design space, so a design that touches the domain boundary still closes into a
manifold. Marching **tetrahedra** at iso `0.5` (six tetrahedra per cube with a
shared diagonal, so neighbouring cells agree on every face) produces the surface;
each triangle is oriented from the inside/outside centroids and the whole mesh is
flipped if its signed volume is negative. The triangles are written directly as a
binary STL - no smoothing and no repair pass. A watertightness check (every edge
shared by exactly two triangles), plus non-manifold, duplicate-triangle and
positive-volume checks, gates the export.

## 9. Pinned constants

| Symbol | Value | Notes |
|---|---|---|
| `E_0` | 1 | Nondimensional. |
| `E_min` | 1e-6 (3D), 1e-9 (2D anchor) | Per-problem. The 2D reference uses 1e-9 to match the published listing; see §7. |
| `ν` | 0.3 | |
| `p` | 3 | SIMP penalty. |
| `r_min` | 1.5 h (3D), 2.4 (2D MBB anchor) | Documented per problem. |
| move limit | 0.2 | |
| OC damping | 0.5 | Exponent on `B`. |
| `η` | 0.5 | Projection. |
| β schedule | 1,2,4,8,16,32 | Every `iterationsPerBeta` iterations (no change trigger). |
| volume tol | 1e-3 (λ width) / 1e-4 / 1e-6 | Relative volume gap: the bisection stops on a `1e-3` relative λ width by default; the app and M6 pass `1e-4`, G5.2 `1e-6`. |
| CG tol | 1e-10 / 1e-4 / 1e-6 | Relative **true** residual, per path: `1e-10` is the `pcg`/`optimize3d` default, `1e-4` the shipped app and M6 held-out, `1e-6` `mg-bench`, `1e-8` the G4.2 coarse solve. |
| CG max iterations | 2000 / 1500 / 500 | App and M6 `2000`; `optimize3d` default `1500`; `mg-bench` G4.3/G4.4 `500`. A hit here is a failure to report, not a pass. |
| Isosurface threshold | 0.5 | On the projected density, sampled at element centres. |
