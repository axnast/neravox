import "./style.css";
import {
  APP_NAME,
  APP_TAGLINE,
  APP_VERSION,
  COMMERCIAL_EMAIL,
  COMMERCIAL_MAILTO,
  REPO_URL,
} from "./config";
import { el } from "./ui/dom";
import { formatBytes, formatCount, formatGridSide } from "./ui/format";
import {
  MAX_STORAGE_BINDINGS,
  describeAdapter,
  describeProbeFailure,
  probeDevice,
  type DeviceReport,
  type DeviceLimits,
} from "./gpu/device";
import { runHelloCompute } from "./gpu/hello";
import { createDesignApp, type DesignApp } from "./ui/app";

const app = document.getElementById("app")!;

/**
 * Handles for automated capture (scripts/probe-device.mjs) and for poking at a
 * running optimization from the console. Not part of the app's API.
 */
const debug = globalThis as typeof globalThis & {
  __neravox?: {
    report?: DeviceReport;
    error?: string;
    hello?: unknown;
    app?: DesignApp;
    run?: () => Promise<unknown>;
    download?: () => Uint8Array | null;
  };
};

function link(href: string, text: string): HTMLAnchorElement {
  return el("a", { href, target: "_blank", rel: "noreferrer", text });
}

function facts(rows: Array<[string, Node | string]>): HTMLElement {
  const dl = el("dl", { class: "facts" });
  for (const [term, value] of rows) {
    dl.append(el("dt", { text: term }), el("dd", {}, value));
  }
  return dl;
}

function isByteLimit(key: string): boolean {
  return /Size$/.test(key) || key === "maxStorageBufferBindingSize";
}

function limitsTable(limits: DeviceLimits): HTMLElement {
  const body = el("tbody");
  for (const [key, value] of Object.entries(limits)) {
    if (value === undefined) continue;
    body.append(
      el(
        "tr",
        {},
        el("th", { scope: "row", text: key }),
        el("td", {
          class: "num",
          text: isByteLimit(key) ? formatBytes(value) : formatCount(value),
        }),
        el("td", { class: "num muted", text: String(value) }),
      ),
    );
  }
  return el(
    "table",
    { class: "limits" },
    el(
      "thead",
      {},
      el(
        "tr",
        {},
        el("th", { text: "Limit" }),
        el("th", { text: "Value" }),
        el("th", { text: "Raw" }),
      ),
    ),
    body,
  );
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

function downloadReport(report: DeviceReport): void {
  const stamp = report.timestamp.replace(/[:.]/g, "-");
  const blob = new Blob([JSON.stringify(report, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const anchor = el("a", { href: url, download: `neravox-device-${stamp}.json` });
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function renderFailure(code: Parameters<typeof describeProbeFailure>[0]): void {
  const body = document.getElementById("probe-body")!;
  const status = document.getElementById("probe-status")!;
  status.textContent = "not available";
  status.className = "pill pill--bad";

  body.replaceChildren(
    el("p", { class: "callout callout--bad", text: describeProbeFailure(code) }),
    el(
      "p",
      { class: "muted" },
      "WebGPU is unavailable, so the 3D solver runs on the CPU fallback at a smaller grid (16 × 8 × 8). The device probe reports why WebGPU stopped. Details: ",
      link(`${REPO_URL}#requirements`, "requirements"),
      ".",
    ),
  );
}

function renderReport(report: DeviceReport, device: GPUDevice): void {
  const body = document.getElementById("probe-body")!;
  const status = document.getElementById("probe-status")!;
  status.textContent = "WebGPU ready";
  status.className = "pill pill--ok";

  const hello = el("p", { class: "mono muted", text: "running compute round-trip…" });
  const json = JSON.stringify(report, null, 2);

  const copy = el("button", {
    type: "button",
    class: "btn",
    text: "Copy report JSON",
    onclick: async () => {
      const ok = await copyText(json);
      copy.textContent = ok ? "Copied" : "Copy failed";
      setTimeout(() => (copy.textContent = "Copy report JSON"), 1400);
    },
  });
  const save = el("button", {
    type: "button",
    class: "btn btn--primary",
    text: "Download report JSON",
    onclick: () => downloadReport(report),
  });

  body.replaceChildren(
    facts([
      ["Adapter", describeAdapter(report.adapter)],
      [
        "Fallback adapter",
        report.isFallbackAdapter ? "yes — software or compatibility path" : "no",
      ],
      ["Features", report.features.length ? report.features.join(", ") : "none"],
      ["Largest storage binding", formatBytes(report.limits.maxStorageBufferBindingSize ?? 0)],
      ["Largest single buffer", formatBytes(report.limits.maxBufferSize ?? 0)],
      [
        "Design-space capacity",
        report.capacity.limitedBy === "binding-slots"
          ? `${formatGridSide(report.capacity.approxMaxGridSide)} by bytes; ${formatGridSide(
              Math.floor(Math.cbrt(report.capacity.approxMaxElementsBySlots)),
            )} after the ${report.capacity.storageBindingsPerStage}-slot budget`
          : formatGridSide(report.capacity.approxMaxGridSide),
      ],
      [
        "Workgroup",
        `${formatCount(report.limits.maxComputeInvocationsPerWorkgroup ?? 0)} invocations`,
      ],
    ]),
    el(
      "p",
      { class: "note" },
      "Capacity is a ceiling: the largest cube whose nodal field fits in one storage binding. A CG step needs ",
      el("em", { text: `${MAX_STORAGE_BINDINGS} fields` }),
      " that size, and each shader stage can bind only ",
      el("em", { text: `${report.capacity.storageBindingsPerStage || "a limited number of"}` }),
      " storage buffers, so the practical limit is the smaller of the two numbers shown. Milestone 4 targets one million elements.",
    ),
    hello,
    el("div", { class: "actions" }, copy, save),
    el(
      "p",
      { class: "note" },
      "Download this and drop it in ",
      el("code", { text: "bench/results/" }),
      ", then run ",
      el("code", { text: "npm run bench" }),
      ". That is how the benchmark report stays tied to real hardware.",
    ),
    el(
      "details",
      {},
      el("summary", { text: `All ${Object.keys(report.limits).length} recorded limits` }),
      limitsTable(report.limits),
    ),
  );

  void runHelloCompute(device).then((result) => {
    hello.textContent = result.message;
    hello.className = result.ok ? "mono ok" : "mono bad";
    if (debug.__neravox) debug.__neravox.hello = result;
  });
}

function shell(): HTMLElement {
  return el(
    "div",
    { class: "shell" },
    el(
      "header",
      { class: "hero" },
      el("p", { class: "eyebrow", text: "topology optimization · webgpu" }),
      el("h1", { text: APP_NAME }),
      el("p", { class: "tagline", text: APP_TAGLINE }),
      el(
        "p",
        { class: "lede" },
        "Define a design space, supports and loads. Neravox searches for the stiffest layout of material that fits a volume budget, then hands you an STL. No install, no server, no upload.",
      ),
      el(
        "div",
        { class: "pills" },
        el("span", { class: "pill", text: `v${APP_VERSION}` }),
        el("a", {
          class: "pill pill--ghost",
          href: COMMERCIAL_MAILTO,
          text: "commercial use? get a licence",
        }),
      ),
    ),

    el(
      "div",
      { id: "design-host" },
      el(
        "section",
        { class: "card" },
        el(
          "div",
          { class: "card-head" },
          el("h2", { text: "Design space" }),
          el("span", { class: "pill pill--wait", text: "starting…" }),
        ),
        el("p", { class: "muted", text: "Preparing the WebGPU device." }),
      ),
    ),

    el(
      "section",
      { class: "card" },
      el(
        "div",
        { class: "card-head" },
        el("h2", { text: "Device probe" }),
        el("span", { id: "probe-status", class: "pill pill--wait", text: "probing…" }),
      ),
      el(
        "div",
        { id: "probe-body" },
        el("p", { class: "muted", text: "Asking the adapter for its limits…" }),
      ),
    ),

    el(
      "section",
      { class: "card card--quiet" },
      el("div", { class: "card-head" }, el("h2", { text: "What this will do" })),
      el(
        "div",
        { class: "grid3" },
        el(
          "div",
          {},
          el("h3", { text: "Voxel SIMP" }),
          el("p", {
            text: "Hex8 elements, one shared 24×24 stiffness matrix, K never assembled. That is what keeps a million elements inside GPU memory.",
          }),
        ),
        el(
          "div",
          {},
          el("h3", { text: "PCG + multigrid" }),
          el("p", {
            text: "Conjugate gradients with a geometric multigrid preconditioner — the part that decides whether a browser can solve this at a useful resolution.",
          }),
        ),
        el(
          "div",
          {},
          el("h3", { text: "Printable output" }),
          el("p", {
            text: "Density filter, Heaviside projection, marching tetrahedra at 0.5, binary STL. The surface is watertight by construction, not by repair.",
          }),
        ),
      ),
    ),

    el(
      "section",
      { class: "card card--quiet", id: "licensing" },
      el("div", { class: "card-head" }, el("h2", { text: "Licence" })),
      el(
        "p",
        {},
        "Neravox is free for personal, hobby, research, educational and other noncommercial use under the PolyForm Noncommercial License 1.0.0. ",
        el("strong", {
          text: "Commercial use — including commercial engineering projects and internal company tools — is not granted by that licence.",
        }),
        " It needs a separate written licence from the copyright holder.",
      ),
      el(
        "p",
        {},
        "To request one, email ",
        link(COMMERCIAL_MAILTO, COMMERCIAL_EMAIL),
        " with the subject “Neravox commercial license”. Include your company, intended use, deployment and rough scale. ",
        link(`${REPO_URL}/blob/main/COMMERCIAL.md`, "Read the commercial licensing notes"),
        ".",
      ),
      el("p", {
        class: "muted",
        text: "No commercial licence exists until it is agreed in writing. Nothing about your designs is uploaded; they never leave this tab.",
      }),
    ),

    el(
      "footer",
      { class: "foot" },
      el(
        "p",
        {},
        link(`${REPO_URL}/blob/main/docs/METHOD.md`, "Method"),
        " · ",
        link(`${REPO_URL}/blob/main/docs/ROADMAP.md`, "Roadmap"),
        " · ",
        link(`${REPO_URL}/tree/main/docs/gates`, "Validation gates"),
        " · ",
        link(REPO_URL, "Source"),
      ),
      el("p", { class: "muted", text: `${APP_NAME} v${APP_VERSION}` }),
      el(
        "p",
        { class: "muted" },
        "Free for personal, hobby, research and educational use under the PolyForm Noncommercial license. ",
        "Design files never leave this tab. ",
        el("strong", {
          text: "Commercial use — including commercial engineering — requires a licence: ",
        }),
        link(COMMERCIAL_MAILTO, "request one by email"),
        ".",
      ),
    ),
  );
}

app.append(shell());

function mountDesign(device: GPUDevice | null): DesignApp {
  const host = document.getElementById("design-host")!;
  const design = createDesignApp(device);
  host.replaceChildren(design.element);
  if (debug.__neravox) {
    debug.__neravox.app = design;
    debug.__neravox.run = () => design.run();
    debug.__neravox.download = () => design.download();
  }
  return design;
}

void (async () => {
  // `?nogpu` forces the failure path so the fallback UI can be reviewed on a
  // machine that does have WebGPU.
  const forced = new URLSearchParams(location.search).has("nogpu");
  const probe = forced
    ? ({ ok: false, code: "no-webgpu", message: "Forced by ?nogpu." } as const)
    : await probeDevice();
  if (!probe.ok) {
    debug.__neravox = { error: probe.code };
    renderFailure({ code: probe.code, message: probe.message });
    mountDesign(null);
    return;
  }
  debug.__neravox = { report: probe.report };
  mountDesign(probe.device);
  renderReport(probe.report, probe.device);
})();
