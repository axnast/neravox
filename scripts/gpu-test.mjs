#!/usr/bin/env node
/**
 * Runs tests/gpu/main.ts in headless Chrome over CDP and prints its JSON.
 * Uses the Vite dev server so the .ts modules are resolved without a build step.
 */
import { spawn } from "node:child_process";
import { createServer as createTcpServer } from "node:net";
import { existsSync } from "node:fs";
import { rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const ROOT = process.cwd();
const CANDIDATES = [
  process.env.CHROME_PATH,
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
  "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
].filter(Boolean);
const browser = CANDIDATES.find((p) => existsSync(p));
if (!browser) {
  console.error("gpu-test: no Chrome/Edge found; set CHROME_PATH.");
  process.exit(1);
}

function freePort() {
  return new Promise((resolve, reject) => {
    const s = createTcpServer();
    s.on("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

async function waitFor(url, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(url);
      if (r.ok) return r;
    } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`timed out waiting for ${url}`);
}

function connect(wsUrl) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(wsUrl);
    const pending = new Map();
    let id = 1;
    socket.addEventListener("open", () => resolve({ send }));
    socket.addEventListener("error", (e) =>
      reject(new Error(`websocket error ${e.message ?? ""}`)),
    );
    socket.addEventListener("message", (event) => {
      const msg = JSON.parse(event.data);
      const waiter = pending.get(msg.id);
      if (!waiter) return;
      pending.delete(msg.id);
      if (msg.error) waiter.reject(new Error(msg.error.message));
      else waiter.resolve(msg.result);
    });
    function send(method, params = {}) {
      const n = id++;
      socket.send(JSON.stringify({ id: n, method, params }));
      return new Promise((res, rej) => pending.set(n, { resolve: res, reject: rej }));
    }
  });
}

const vitePort = await freePort();
const debugPort = await freePort();
const profile = path.join(os.tmpdir(), `neravox-gputest-${Date.now()}`);
const vite = spawn(
  process.execPath,
  [
    path.join(ROOT, "node_modules", "vite", "bin", "vite.js"),
    "--host",
    "127.0.0.1",
    "--port",
    String(vitePort),
    "--strictPort",
  ],
  { cwd: ROOT, stdio: "ignore" },
);
const chrome = spawn(
  browser,
  [
    "--headless=new",
    `--remote-debugging-port=${debugPort}`,
    `--user-data-dir=${profile}`,
    "--enable-unsafe-webgpu",
    // `NERAVOX_SOFTWARE_GPU=1` asks for the SwiftShader/ANGLE software
    // adapter, which is what CI has. It is slow and not a benchmark device,
    // but it can prove the kernels compile and agree with the CPU.
    ...(process.env.NERAVOX_SOFTWARE_GPU
      ? [
          "--use-angle=swiftshader",
          "--use-gl=angle",
          "--enable-unsafe-swiftshader",
          "--disable-gpu-sandbox",
        ]
      : ["--enable-features=Vulkan", "--disable-gpu-sandbox"]),
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-extensions",
    "about:blank",
  ],
  { stdio: "ignore" },
);

let exitCode = 0;
try {
  await waitFor(`http://127.0.0.1:${vitePort}/gpu-test.html`, 60_000);
  await waitFor(`http://127.0.0.1:${debugPort}/json/version`, 20_000);
  const url = `http://127.0.0.1:${vitePort}/gpu-test.html${
    process.env.NERAVOX_SOFTWARE_GPU ? "?software=1" : ""
  }`;
  const target = await fetch(`http://127.0.0.1:${debugPort}/json/new?${encodeURIComponent(url)}`, {
    method: "PUT",
  }).then((r) => r.json());
  const cdp = await connect(target.webSocketDebuggerUrl);

  let raw = null;
  // A software adapter emulates everything on the CPU; the 20-iteration design
  // parity gate alone takes minutes there.
  const deadline = Date.now() + (process.env.NERAVOX_SOFTWARE_GPU ? 900_000 : 180_000);
  while (!raw && Date.now() < deadline) {
    const r = await cdp.send("Runtime.evaluate", {
      expression: "JSON.stringify(globalThis.__gpuResult ?? null)",
      returnByValue: true,
    });
    const value = r?.result?.value;
    if (typeof value === "string" && value !== "null") raw = value;
    else await new Promise((r) => setTimeout(r, 500));
  }
  if (!raw) {
    const errors = await cdp.send("Runtime.evaluate", {
      expression: "document.querySelector('#out')?.textContent ?? ''",
      returnByValue: true,
    });
    console.error(`gpu-test: no result. Page says: ${String(errors?.result?.value).slice(0, 500)}`);
    exitCode = 1;
  } else {
    const result = JSON.parse(raw);
    console.log(JSON.stringify(result, null, 2));
    const errs = await cdp.send("Runtime.evaluate", {
      expression: "JSON.stringify(globalThis.__gpuErrors ?? [])",
      returnByValue: true,
    });
    const messages = JSON.parse(String(errs?.result?.value ?? "[]"));
    if (messages.length) {
      console.error("gpu-test: WebGPU validation errors:");
      for (const m of messages) console.error(`  ${m}`);
      exitCode = 1;
    }
    if (!result.ok) exitCode = 1;
    if (result.fallback) {
      console.error("gpu-test: fallback adapter — correctness only, no performance claim.");
    }
    if (result.matvec && result.matvec.speedup < 20) {
      console.error(`gpu-test: G3.4 speedup ${result.matvec.speedup.toFixed(1)}x < 20x`);
      exitCode = 1;
    }
  }
} catch (error) {
  console.error(`gpu-test: ${error.message}`);
  exitCode = 1;
} finally {
  chrome.kill();
  vite.kill();
  await rm(profile, { recursive: true, force: true }).catch(() => {});
}
process.exit(exitCode);
