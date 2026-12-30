/**
 * Tiny software 3D viewer for the design surface.
 *
 * 27k triangles is well inside what a canvas painter's-algorithm pass can draw
 * once per frame, which is all this needs: the design changes a few dozen times
 * per run, not sixty times a second. No WebGL context, no render loop, and no
 * dependency — the same reason the rest of the app avoids frameworks.
 */

import type { SurfaceMesh } from "../export/marchingTets.ts";

export interface Viewer {
  readonly element: HTMLCanvasElement;
  setMesh(mesh: SurfaceMesh | null): void;
  draw(): void;
}

export function createViewer(): Viewer {
  const canvas = document.createElement("canvas");
  canvas.className = "viewer";
  canvas.width = 640;
  canvas.height = 420;
  // The canvas is the only way to inspect the design, so it has to be operable
  // without a pointer: focusable, arrow keys orbit, +/- zooms, Home resets.
  canvas.tabIndex = 0;
  canvas.setAttribute("role", "img");
  canvas.setAttribute(
    "aria-label",
    "Design surface. Drag or use the arrow keys to orbit, plus and minus to zoom, Home to reset the view.",
  );

  let mesh: SurfaceMesh | null = null;
  let yaw = 0.7;
  let pitch = 0.45;
  let zoom = 1;
  let dragging = false;
  let lastX = 0;
  let lastY = 0;
  let frame = 0;

  // With reduced motion requested, draw synchronously instead of coalescing
  // through requestAnimationFrame: there is no animation to smooth, and a
  // one-frame lag on every key press reads as a stutter.
  const reducedMotion =
    typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  const schedule = (): void => {
    if (reducedMotion) {
      draw();
      return;
    }
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      draw();
    });
  };

  canvas.addEventListener("pointerdown", (event) => {
    dragging = true;
    lastX = event.clientX;
    lastY = event.clientY;
    canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener("pointerup", (event) => {
    dragging = false;
    canvas.releasePointerCapture(event.pointerId);
  });
  canvas.addEventListener("pointermove", (event) => {
    if (!dragging) return;
    yaw += (event.clientX - lastX) * 0.01;
    pitch = Math.max(-1.5, Math.min(1.5, pitch + (event.clientY - lastY) * 0.01));
    lastX = event.clientX;
    lastY = event.clientY;
    schedule();
  });
  canvas.addEventListener(
    "wheel",
    (event) => {
      event.preventDefault();
      zoom = Math.max(0.25, Math.min(6, zoom * Math.exp(-event.deltaY * 0.001)));
      schedule();
    },
    { passive: false },
  );
  canvas.addEventListener("keydown", (event) => {
    const step = event.shiftKey ? 0.25 : 0.08;
    let handled = true;
    switch (event.key) {
      case "ArrowLeft":
        yaw -= step;
        break;
      case "ArrowRight":
        yaw += step;
        break;
      case "ArrowUp":
        pitch = Math.max(-1.5, pitch - step);
        break;
      case "ArrowDown":
        pitch = Math.min(1.5, pitch + step);
        break;
      case "+":
      case "=":
        zoom = Math.min(6, zoom * (1 + step));
        break;
      case "-":
      case "_":
        zoom = Math.max(0.25, zoom / (1 + step));
        break;
      case "Home":
        yaw = 0.7;
        pitch = 0.45;
        zoom = 1;
        break;
      default:
        handled = false;
    }
    if (handled) {
      event.preventDefault();
      schedule();
    }
  });

  function draw(): void {
    const context = canvas.getContext("2d");
    if (!context) return;
    const dpr = window.devicePixelRatio || 1;
    const width = canvas.clientWidth || canvas.width;
    const height = canvas.clientHeight || canvas.height;
    if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
    }
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    context.clearRect(0, 0, width, height);

    const style = getComputedStyle(canvas);
    context.fillStyle = style.getPropertyValue("--viewer-bg").trim() || "#0b0e13";
    context.fillRect(0, 0, width, height);

    if (!mesh || mesh.triangleCount === 0) {
      context.fillStyle = "rgba(255,255,255,0.35)";
      context.font = "13px ui-sans-serif, system-ui, sans-serif";
      context.textAlign = "center";
      context.fillText("run an optimization to see the design", width / 2, height / 2);
      return;
    }

    // Camera: orbit around the mesh centre, orthographic projection.
    let minX = Infinity,
      minY = Infinity,
      minZ = Infinity;
    let maxX = -Infinity,
      maxY = -Infinity,
      maxZ = -Infinity;
    for (let v = 0; v < mesh.vertexCount; v++) {
      const x = mesh.positions[3 * v]!;
      const y = mesh.positions[3 * v + 1]!;
      const z = mesh.positions[3 * v + 2]!;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (z < minZ) minZ = z;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
      if (z > maxZ) maxZ = z;
    }
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    const cz = (minZ + maxZ) / 2;
    const diagonal = Math.hypot(maxX - minX, maxY - minY, maxZ - minZ) || 1;
    const scale = (0.42 * Math.min(width, height) * zoom * 1.6) / diagonal;

    const cosYaw = Math.cos(yaw);
    const sinYaw = Math.sin(yaw);
    const cosPitch = Math.cos(pitch);
    const sinPitch = Math.sin(pitch);
    // right = (cos yaw, 0, -sin yaw); up = (sin yaw sin pitch, cos pitch, cos yaw sin pitch)
    // forward (toward viewer) = (sin yaw cos pitch, -sin pitch, cos yaw cos pitch)
    const sx = width / 2;
    const sy = height / 2;
    const px = new Float64Array(mesh.vertexCount);
    const py = new Float64Array(mesh.vertexCount);
    const pz = new Float64Array(mesh.vertexCount);
    for (let v = 0; v < mesh.vertexCount; v++) {
      const x = mesh.positions[3 * v]! - cx;
      const y = mesh.positions[3 * v + 1]! - cy;
      const z = mesh.positions[3 * v + 2]! - cz;
      px[v] = sx + scale * (x * cosYaw - z * sinYaw);
      py[v] = sy - scale * (x * sinYaw * sinPitch + y * cosPitch + z * cosYaw * sinPitch);
      pz[v] = x * sinYaw * cosPitch - y * sinPitch + z * cosYaw * cosPitch;
    }

    const order = new Uint32Array(mesh.triangleCount);
    const depth = new Float64Array(mesh.triangleCount);
    for (let t = 0; t < mesh.triangleCount; t++) {
      order[t] = t;
      depth[t] =
        pz[mesh.indices[3 * t]!]! + pz[mesh.indices[3 * t + 1]!]! + pz[mesh.indices[3 * t + 2]!]!;
    }
    const sorted = Array.from(order).sort((a, b) => depth[a]! - depth[b]!);

    // Light in view space, fixed to the camera so shading stays readable.
    const lightX = -0.4;
    const lightY = 0.72;
    const lightZ = 0.57;
    for (const t of sorted) {
      const a = mesh.indices[3 * t]!;
      const b = mesh.indices[3 * t + 1]!;
      const c = mesh.indices[3 * t + 2]!;
      const ax = mesh.positions[3 * a]!;
      const ay = mesh.positions[3 * a + 1]!;
      const az = mesh.positions[3 * a + 2]!;
      const ux = mesh.positions[3 * b]! - ax;
      const uy = mesh.positions[3 * b + 1]! - ay;
      const uz = mesh.positions[3 * b + 2]! - az;
      const vx = mesh.positions[3 * c]! - ax;
      const vy = mesh.positions[3 * c + 1]! - ay;
      const vz = mesh.positions[3 * c + 2]! - az;
      let nx = uy * vz - uz * vy;
      let ny = uz * vx - ux * vz;
      let nz = ux * vy - uy * vx;
      const length = Math.hypot(nx, ny, nz) || 1;
      nx /= length;
      ny /= length;
      nz /= length;
      // Rotate the normal into view space to shade relative to the camera.
      const vnx = nx * cosYaw - nz * sinYaw;
      const vny = nx * sinYaw * sinPitch + ny * cosPitch + nz * cosYaw * sinPitch;
      const vnz = nx * sinYaw * cosPitch - ny * sinPitch + nz * cosYaw * cosPitch;
      const lambert = Math.abs(vnx * lightX + vny * lightY + vnz * lightZ);
      const shade = 0.28 + 0.72 * lambert;
      const r = Math.round(52 * shade + 18);
      const g = Math.round(126 * shade + 22);
      const bl = Math.round(196 * shade + 30);
      context.fillStyle = `rgb(${r},${g},${bl})`;
      context.beginPath();
      context.moveTo(px[a]!, py[a]!);
      context.lineTo(px[b]!, py[b]!);
      context.lineTo(px[c]!, py[c]!);
      context.closePath();
      context.fill();
    }
  }

  return {
    element: canvas,
    setMesh(next) {
      mesh = next;
      schedule();
    },
    draw,
  };
}
