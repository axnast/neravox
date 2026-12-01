# Design notes

Working document. Record decisions and their reasons here as they are made.

## Open questions
- float32-only CG at high stiffness contrast: raise minimum stiffness, rely on multigrid, or mixed-precision defect correction?
- Storage-buffer binding limits vs target resolution on typical GPUs
- CPU reference in TypeScript only, or Rust/WASM as well?
