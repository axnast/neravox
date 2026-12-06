#!/usr/bin/env node
/**
 * G5.6: end-to-end app check in headless Chromium.
 *
 * Serves dist/, drives the page over CDP, runs the 32x16x16 cantilever on the
 * GPU, downloads the STL the app produces, and checks it with the same
 * topology code the app uses. Also loads ?nogpu and asserts the CPU fallback
 * is what the user sees when WebGPU is missing.
 *
 * Build first: `npm run build && npm run e2e`.
 *
 * Every request the page makes after load is recorded; the gate is zero.
 * WebGPU shader compilation is not a network request. An initial document, its
 * JS and CSS are excluded by construction.
 */
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { createServer as createTcpServer } from "node:net";
import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { parseBinaryStl } from "../src/export/stl.ts";
import { meshStats, watertightProblems } from "../src/export/meshStats.ts";

const ROOT = process.cwd();
const DIST = path.join(ROOT, "dist");
const DOWNLOADS = path.join(os.tmpdir(), `neravox-e2e-${Date.now()}`);
const ITER_ARG = process.argv.find((a) => a.startsWith("--iterations="));
const ITERATIONS = ITER_ARG ? Number(ITER_ARG.slice("--iterations=".length)) : 72;
const SHOT_ARG = process.argv.find((a) => a.startsWith("--shot="));
const KEEP = process.argv.includes("--keep");
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".wasm": "application/wasm",
};

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
  "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
].filter(Boolean);

function findBrowser() {
  for (const candidate of CHROME_CANDIDATES) if (existsSync(candidate)) return candidate;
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
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url);
      if (response.ok) return await response.json();
    } catch {
      // keep trying
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`timed out waiting for ${url}`);
}

function connect(wsUrl) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(wsUrl);
    const pending = new Map();
    const listeners = [];
    let nextId = 1;
    socket.addEventListener("open", () =>
      resolve({
        send,
        on(method, callback) {
          listeners.push({ method, callback });
        },
      }),
    );
    socket.addEventListener("error", (event) =>
      reject(new Error(`websocket error ${event.message ?? ""}`)),
    );
    socket.addEventListener("message", (event) => {
      const message = JSON.parse(event.data);
      if (message.id) {
        const waiter = pending.get(message.id);
        if (!waiter) return;
        pending.delete(message.id);
        if (message.error) waiter.reject(new Error(message.error.message));
        else waiter.resolve(message.result);
        return;
      }
      for (const listener of listeners) {
        if (listener.method === message.method) listener.callback(message.params);
      }
    });
    function send(method, params = {}) {
      const id = nextId++;
      socket.send(JSON.stringify({ id, method, params }));
      return new Promise((res, rej) => pending.set(id, { resolve: res, reject: rej }));
    }
  });
}

async function evaluate(cdp, expression, timeoutMs = 30_000) {
  const result = await cdp.send("Runtime.evaluate", {
    expression,
    awaitPromise: true,
    returnByValue: true,
    timeout: timeoutMs,
  });
  if (result?.exceptionDetails) {
    const text =
      result.exceptionDetails.exception?.description ??
      result.exceptionDetails.text ??
      "evaluation failed";
    throw new Error(text);
  }
  return result?.result?.value;
}

async function waitFor(cdp, expression, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await evaluate(cdp, expression)) return true;
    await new Promise((r) => setTimeout(r, 200));
  }
  return false;
}

async function main() {
  if (typeof WebSocket === "undefined") {
    console.error("e2e: needs Node 22 or newer (global WebSocket).");
    process.exit(1);
  }
  if (!existsSync(path.join(DIST, "index.html"))) {
    console.error("e2e: dist/ is missing. Run `npm run build` first.");
    process.exit(1);
  }
  const browser = findBrowser();
  if (!browser) {
    console.error("e2e: no Chrome or Edge found. Set CHROME_PATH to a Chromium binary.");
    process.exit(1);
  }

  await mkdir(DOWNLOADS, { recursive: true });
  const { server, port: httpPort } = await serveDist();
  const debugPort = await freePort();
  const profile = path.join(os.tmpdir(), `neravox-e2e-profile-${Date.now()}`);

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

  const report = { gate: "G5.6", ok: false, notes: [], browser, benchmarkable: false };
  let exitCode = 0;
  try {
    await waitForJson(`http://127.0.0.1:${debugPort}/json/version`, 20_000);
    const browserWs = (await (await fetch(`http://127.0.0.1:${debugPort}/json/version`)).json())
      .webSocketDebuggerUrl;
    const browserCdp = await connect(browserWs);
    await browserCdp.send("Browser.setDownloadBehavior", {
      behavior: "allow",
      downloadPath: DOWNLOADS,
      eventsEnabled: true,
    });

    const url = `http://127.0.0.1:${httpPort}/`;
    const target = await fetch(
      `http://127.0.0.1:${debugPort}/json/new?${encodeURIComponent(url)}`,
      {
        method: "PUT",
      },
    ).then((r) => r.json());
    const cdp = await connect(target.webSocketDebuggerUrl);
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    await cdp.send("Network.enable");
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: 1280,
      height: 1100,
      deviceScaleFactor: 1,
      mobile: false,
    });

    const requests = [];
    let loaded = false;
    cdp.on("Network.requestWillBeSent", (params) => {
      requests.push({ url: params.request.url, type: params.type, loaded });
    });
    cdp.on("Page.loadEventFired", () => {
      loaded = true;
    });

    const ready = await waitFor(cdp, "Boolean(globalThis.__neravox)", 30_000);
    if (!ready) throw new Error("the app never initialised");
    const probeError = await evaluate(cdp, "globalThis.__neravox?.error ?? null");
    if (probeError) throw new Error(`headless WebGPU unavailable: ${probeError}`);

    const deviceReport = await evaluate(cdp, "JSON.stringify(globalThis.__neravox.report ?? null)");
    report.deviceReport = deviceReport ? JSON.parse(deviceReport) : null;
    report.adapter = report.deviceReport?.adapter ?? null;
    report.userAgent =
      report.deviceReport?.userAgent ?? (await evaluate(cdp, "navigator.userAgent"));
    report.isFallbackAdapter = report.deviceReport?.isFallbackAdapter ?? false;

    // Give the first frame time to paint before we call anything post-load.
    await new Promise((r) => setTimeout(r, 500));
    const postLoadStart = requests.length;

    await evaluate(
      cdp,
      `(() => {
         const input = document.querySelector('input[type=number]');
         if (input) input.value = ${JSON.stringify(String(ITERATIONS))};
         return true;
       })()`,
    );
    const started = Date.now();
    const run = await evaluate(
      cdp,
      "globalThis.__neravox.run().then(r => JSON.parse(JSON.stringify(r)))",
      30 * 60_000,
    );
    report.run = { ...run, wallMs: Date.now() - started };
    report.notes.push(
      `ran ${run.iterations} design iterations in ${((Date.now() - started) / 1000).toFixed(1)} s`,
    );

    const downloaded = await evaluate(cdp, "Boolean(globalThis.__neravox.download())");
    if (!downloaded) throw new Error("the app produced no STL bytes");

    let file = null;
    const deadline = Date.now() + 30_000;
    while (!file && Date.now() < deadline) {
      const entries = await readdir(DOWNLOADS).catch(() => []);
      const stl = entries.find((name) => name.endsWith(".stl"));
      if (stl) file = path.join(DOWNLOADS, stl);
      else await new Promise((r) => setTimeout(r, 200));
    }
    if (!file) throw new Error(`no STL landed in ${DOWNLOADS}`);

    const bytes = await readFile(file);
    const mesh = parseBinaryStl(new Uint8Array(bytes));
    const stats = meshStats(mesh);
    const problems = watertightProblems(mesh);
    report.stl = {
      file: path.basename(file),
      bytes: bytes.length,
      triangles: stats.triangleCount,
      boundaryEdges: stats.boundaryEdges,
      nonManifoldEdges: stats.nonManifoldEdges,
      duplicateTriangles: stats.duplicateTriangles,
      volume: stats.volume,
      fieldVolume: run.fieldVolume,
      volumeErrorPct: +((stats.volume / run.fieldVolume - 1) * 100).toFixed(2),
      problems,
    };

    const postLoad = requests.slice(postLoadStart).filter((r) => r.loaded || r.type === "Other");
    report.postLoadRequests = postLoad;
    report.zeroPostLoadRequests = postLoad.length === 0;

    if (SHOT_ARG) {
      const shot = await cdp.send("Page.captureScreenshot", {
        format: "png",
        captureBeyondViewport: true,
      });
      await writeFile(SHOT_ARG.slice("--shot=".length), Buffer.from(shot.data, "base64"));
    }

    // --- CPU fallback ------------------------------------------------------
    const fallbackUrl = `http://127.0.0.1:${httpPort}/?nogpu`;
    const target2 = await fetch(
      `http://127.0.0.1:${debugPort}/json/new?${encodeURIComponent(fallbackUrl)}`,
      { method: "PUT" },
    ).then((r) => r.json());
    const cdp2 = await connect(target2.webSocketDebuggerUrl);
    await cdp2.send("Page.enable");
    await cdp2.send("Runtime.enable");
    const fallbackReady = await waitFor(cdp2, "Boolean(globalThis.__neravox?.app)", 30_000);
    if (!fallbackReady) throw new Error("the fallback page never mounted the design card");
    const fallbackText = await evaluate(
      cdp2,
      "document.querySelector('#design-host')?.textContent ?? ''",
    );
    report.cpuFallback = {
      shown: /CPU fallback/.test(fallbackText),
      text: fallbackText.replace(/\s+/g, " ").slice(0, 220),
    };
    const cpuRun = await evaluate(
      cdp2,
      `(() => {
         const input = document.querySelector('input[type=number]');
         if (input) input.value = '6';
         return globalThis.__neravox.run().then((r) => r.path);
       })()`,
      10 * 60_000,
    );
    report.cpuFallback.path = cpuRun;

    report.ok =
      problems.length === 0 &&
      stats.boundaryEdges === 0 &&
      stats.nonManifoldEdges === 0 &&
      stats.volume > 0 &&
      Math.abs(stats.volume / run.fieldVolume - 1) <= 0.03 &&
      report.zeroPostLoadRequests &&
      report.cpuFallback.shown &&
      report.cpuFallback.path === "cpu";
    report.benchmarkable = report.ok;
    if (!report.ok) exitCode = 1;
  } catch (error) {
    report.error = error instanceof Error ? error.message : String(error);
    exitCode = 1;
  } finally {
    child.kill();
    server.close();
    if (!KEEP) {
      await rm(profile, { recursive: true, force: true }).catch(() => {});
      await rm(DOWNLOADS, { recursive: true, force: true }).catch(() => {});
    }
  }

  console.log(JSON.stringify(report, null, 2));
  process.exit(exitCode);
}

await main();
