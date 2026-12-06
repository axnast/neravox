#!/usr/bin/env node
/**
 * Captures a device report from a real browser without touching your profile.
 *
 * Serves dist/, launches headless Chrome (or Edge) with remote debugging,
 * reads the probe the page already ran, and writes the JSON into
 * bench/results/. Build first: `npm run build && npm run probe`.
 *
 * Headless WebGPU is best-effort: on machines where the headless path has no
 * adapter the script says so and exits non-zero. An interactive run
 * (`npm run dev`, then "Download report JSON") is always authoritative.
 */
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { createServer as createTcpServer } from "node:net";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import os from "node:os";

const ROOT = process.cwd();
const DIST = path.join(ROOT, "dist");
const RESULTS = path.join(ROOT, "bench", "results");
const OUT_ARG = process.argv.find((a) => a.startsWith("--out="));
const SHOT_ARG = process.argv.find((a) => a.startsWith("--shot="));
const PAGE_ARG = process.argv.find((a) => a.startsWith("--page="));
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".wasm": "application/wasm",
  ".map": "application/json",
};

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
  "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-stable",
  "/usr/bin/chromium",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
].filter(Boolean);

function findBrowser() {
  for (const candidate of CHROME_CANDIDATES) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createTcpServer();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

function serveDist() {
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const rel = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
    const file = path.join(DIST, decodeURIComponent(rel));
    const inside = path.relative(DIST, file);
    if (!inside || inside.startsWith("..") || path.isAbsolute(inside) || !existsSync(file)) {
      res.writeHead(404).end("not found");
      return;
    }
    try {
      const body = await readFile(file);
      res.writeHead(200, {
        "content-type": MIME[path.extname(file)] ?? "application/octet-stream",
      });
      res.end(body);
    } catch {
      res.writeHead(500).end("read error");
    }
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve({ server, port: server.address().port }));
  });
}

async function waitForJson(url, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let lastError = "";
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url);
      if (response.ok) return await response.json();
    } catch (error) {
      lastError = String(error);
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`timed out waiting for ${url} ${lastError}`);
}

/** Minimal CDP client over the page target's WebSocket. */
function connect(wsUrl) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(wsUrl);
    const pending = new Map();
    let nextId = 1;
    socket.addEventListener("open", () => resolve({ send }));
    socket.addEventListener("error", (event) =>
      reject(new Error(`websocket error ${event.message ?? ""}`)),
    );
    socket.addEventListener("message", (event) => {
      const message = JSON.parse(event.data);
      const waiter = pending.get(message.id);
      if (!waiter) return;
      pending.delete(message.id);
      if (message.error) waiter.reject(new Error(message.error.message));
      else waiter.resolve(message.result);
    });
    function send(method, params = {}) {
      const id = nextId++;
      socket.send(JSON.stringify({ id, method, params }));
      return new Promise((res, rej) => pending.set(id, { resolve: res, reject: rej }));
    }
  });
}

async function capture(cdp, file) {
  // Let the card finish painting before capturing.
  await new Promise((r) => setTimeout(r, 600));
  const shot = await cdp.send("Page.captureScreenshot", {
    format: "png",
    captureBeyondViewport: true,
  });
  await writeFile(file, Buffer.from(shot.data, "base64"));
  console.log(`probe: screenshot ${path.relative(ROOT, file)}`);
}

async function main() {
  if (typeof WebSocket === "undefined") {
    console.error(
      "probe: needs Node 22 or newer (global WebSocket). Use the page's download button instead.",
    );
    process.exit(1);
  }
  if (!existsSync(path.join(DIST, "index.html"))) {
    console.error("probe: dist/ is missing. Run `npm run build` first.");
    process.exit(1);
  }
  const browser = findBrowser();
  if (!browser) {
    console.error("probe: no Chrome or Edge found. Set CHROME_PATH to a Chromium binary.");
    process.exit(1);
  }

  const { server, port: httpPort } = await serveDist();
  const debugPort = await freePort();
  const profile = path.join(os.tmpdir(), `neravox-probe-${Date.now()}`);
  const page = PAGE_ARG ? PAGE_ARG.slice("--page=".length) : "";
  const url = `http://127.0.0.1:${httpPort}/${page}`;

  const child = spawn(
    browser,
    [
      "--headless=new",
      `--remote-debugging-port=${debugPort}`,
      `--user-data-dir=${profile}`,
      "--enable-unsafe-webgpu",
      "--enable-features=Vulkan",
      "--disable-gpu-sandbox",
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-extensions",
      "about:blank",
    ],
    { stdio: "ignore" },
  );

  let exitCode = 0;
  try {
    await waitForJson(`http://127.0.0.1:${debugPort}/json/version`, 20_000);
    const target = await fetch(
      `http://127.0.0.1:${debugPort}/json/new?${encodeURIComponent(url)}`,
      {
        method: "PUT",
      },
    ).then((r) => r.json());
    const cdp = await connect(target.webSocketDebuggerUrl);
    await cdp.send("Page.enable");
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: 1200,
      height: 1000,
      deviceScaleFactor: 2,
      mobile: false,
    });

    let report = null;
    const deadline = Date.now() + 30_000;
    while (!report && Date.now() < deadline) {
      const result = await cdp.send("Runtime.evaluate", {
        expression: "JSON.stringify(globalThis.__neravox?.report ?? null)",
        returnByValue: true,
      });
      const value = result?.result?.value;
      if (typeof value === "string" && value !== "null") report = JSON.parse(value);
      else await new Promise((r) => setTimeout(r, 250));
    }

    if (!report) {
      if (SHOT_ARG) await capture(cdp, SHOT_ARG.slice("--shot=".length));
      const hello = await cdp.send("Runtime.evaluate", {
        expression: "document.querySelector('#probe-body')?.textContent ?? ''",
        returnByValue: true,
      });
      console.error("probe: the page never produced a device report.");
      console.error(`probe: page said: ${String(hello?.result?.value).slice(0, 400)}`);
      exitCode = 1;
    } else if (report) {
      await mkdir(RESULTS, { recursive: true });
      const stamp = report.timestamp.replace(/[:.]/g, "-");
      const out = OUT_ARG
        ? OUT_ARG.slice("--out=".length)
        : path.join(RESULTS, `${stamp}-device.json`);
      await writeFile(out, `${JSON.stringify(report, null, 2)}\n`, "utf8");
      console.log(`probe: wrote ${path.relative(ROOT, out)}`);
      console.log(
        `probe: ${report.adapter.vendor || "?"} · ${report.adapter.architecture || "?"} · ` +
          `${(report.limits.maxStorageBufferBindingSize / 1024 ** 2).toFixed(0)} MiB binding · ` +
          `≈ ${report.capacity.approxMaxGridSide}³ elements`,
      );
      if (report.isFallbackAdapter) {
        console.warn(
          "probe: this is a fallback (software) adapter — do not use it for benchmarks.",
        );
      }
      if (SHOT_ARG) await capture(cdp, SHOT_ARG.slice("--shot=".length));
    }
  } catch (error) {
    console.error(`probe: ${error.message}`);
    exitCode = 1;
  } finally {
    child.kill();
    server.close();
    await rm(profile, { recursive: true, force: true }).catch(() => {});
  }
  process.exit(exitCode);
}

await main();
