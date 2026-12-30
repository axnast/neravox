/**
 * WebGPU device probe.
 *
 * Neravox is bounded by what the adapter hands over: a single storage-buffer
 * binding caps the size of one field, and a nodal displacement field costs 12
 * bytes per element (three f32 degrees of freedom). The derived numbers below
 * convert raw driver limits into the only figure a user cares about — how big a
 * design space fits on this machine.
 *
 * Nothing here is assumed. Everything is measured on the device that runs it,
 * and the report is what benchmark records are stamped with.
 */

export const REPORT_SCHEMA = 1;
export const TOOL = "neravox";

/**
 * The limits worth recording. Listed explicitly instead of enumerating
 * `GPUSupportedLimits` so the report has a stable shape across browsers and
 * across @webgpu/types versions.
 */
export const LIMIT_KEYS = [
  "maxStorageBufferBindingSize",
  "maxBufferSize",
  "maxStorageBuffersPerShaderStage",
  "maxStorageTexturesPerShaderStage",
  "maxSamplersPerShaderStage",
  "maxBindGroups",
  "maxComputeWorkgroupStorageSize",
  "maxComputeInvocationsPerWorkgroup",
  "maxComputeWorkgroupSizeX",
  "maxComputeWorkgroupSizeY",
  "maxComputeWorkgroupSizeZ",
  "maxComputeWorkgroupsPerDimension",
  "maxUniformBufferBindingSize",
  "maxTextureDimension2D",
] as const;

export type LimitKey = (typeof LIMIT_KEYS)[number];
export type DeviceLimits = Partial<Record<LimitKey, number>>;

/** Bytes per element in a nodal field: 3 f32 components (ux, uy, uz). */
export const BYTES_PER_ELEMENT_FIELD = 12;

/** Elements assumed when quoting whether a 1M-element solve fits. */
export const MILLION_ELEMENTS = 1_000_000;

export interface AdapterInfo {
  vendor: string;
  architecture: string;
  device: string;
  description: string;
}

/**
 * Storage buffers the busiest shader stage binds at once. `pcg/init` binds
 * `b, diag, x, r, z, p` - six - which is more than any other stage in the
 * shipped kernels. `kapply/compute` used to bind six as well (it carried `ke`
 * as a storage buffer); since `ke` is a WGSL `const` it binds five.
 */
export const MAX_STORAGE_BINDINGS = 6;

/**
 * The storage a real run actually allocates, in bytes per element.
 *
 * The 0.2.0 model divided the binding limit by one 12-byte nodal field and
 * reported 178.9M elements on this machine. That number was wrong twice over:
 * the largest single buffer is not a nodal field but the per-element gather
 * scratch (24 f32 = 96 B), and a solve keeps ~380 B per element resident at
 * once. Both numbers below are derived from the shipped kernels, not guessed -
 * `tests/unit/device.test.ts` checks them against `GpuOperator` and `GpuPcg`
 * so the model cannot drift away from the code again.
 */
export const BUFFER_BYTES_PER_ELEMENT = {
  /** `edof`: 24 local DOF indices, u32. */
  edof: 24 * 4,
  /** `partial`: 24 gathered local forces, f32 (kapply/compute). */
  partial: 24 * 4,
  /** `incident`: per node, 8 slots of (element, local node), u32. */
  incident: 16 * 4,
  /** `factors`: the SIMP stiffness multiplier, f32. */
  factors: 4,
} as const;

/**
 * Nodal fields resident at once: `u`, `y`, `diag`, `fixedMask` in the operator,
 * plus `b`, `x`, `r`, `z`, `p`, `q` in the solver. Ten 12-byte fields.
 */
export const RESIDENT_DOF_FIELDS = 10;

/** Platform assumption for "will this fit in memory"; WebGPU reports no VRAM. */
export const ASSUMED_MIN_VRAM_BYTES = 1024 ** 3;

export interface Capacity {
  /** f32 values that fit in one storage-buffer binding. */
  float32PerBinding: number;
  /** Bytes of the largest single buffer per element (the binding-size driver). */
  largestBufferBytesPerElement: number;
  /** Bytes resident per element for one CG step (all buffers, not just one). */
  residentBytesPerElement: number;
  /**
   * Elements whose largest single buffer fits in one binding. This is the hard
   * per-buffer ceiling, not the practical one: a solve keeps `residentBytesPerElement`
   * per element resident across all fields at once.
   */
  approxMaxElements: number;
  approxMaxDof: number;
  approxMaxGridSide: number;
  /** Bytes a 1M-element solve keeps resident. */
  millionElementSolveBytes: number;
  /** Whether that fits in one binding *and* in the assumed memory floor. */
  millionElementSolveFits: boolean;
  /** Storage-buffer bindings one shader stage can see (0 when unreported). */
  storageBindingsPerStage: number;
  /**
   * Largest field a single binding can hold. Distinct from
   * `approxMaxElements`: the working set is resident at the same time, so
   * memory, not one binding, is what a real run runs into.
   */
  approxMaxElementsBySlots: number;
  /**
   * Which limit sets the ceiling for one buffer. D13 measured 8 storage
   * buffers per stage and 4 bind groups on RDNA-2, so buffer *count* can bind
   * before bytes do on weaker devices.
   */
  limitedBy: "binding-size" | "binding-slots" | "unknown";
}

/** Bytes a solve keeps resident per element, once, from the constants above. */
export function residentBytesPerElement(): number {
  return (
    BUFFER_BYTES_PER_ELEMENT.edof +
    BUFFER_BYTES_PER_ELEMENT.partial +
    BUFFER_BYTES_PER_ELEMENT.incident +
    BUFFER_BYTES_PER_ELEMENT.factors +
    RESIDENT_DOF_FIELDS * BYTES_PER_ELEMENT_FIELD
  );
}

/** Bytes a design with `elements` voxels keeps resident for one CG step. */
export function residentBytes(elements: number): number {
  return elements * residentBytesPerElement();
}

/**
 * Pure: does a grid fit this device? Separate from `deriveCapacity` on purpose -
 * a grid can be under the per-buffer ceiling and still be a bad idea, and the
 * UI should say which of the two it hit.
 */
export function gridFit(
  elements: number,
  capacity: Capacity,
): { fits: boolean; reason: "ok" | "buffer" | "memory" | "unknown" } {
  if (!capacity.residentBytesPerElement || !capacity.approxMaxElements) {
    return { fits: false, reason: "unknown" };
  }
  if (elements > capacity.approxMaxElements) return { fits: false, reason: "buffer" };
  if (residentBytes(elements) > ASSUMED_MIN_VRAM_BYTES) return { fits: false, reason: "memory" };
  return { fits: true, reason: "ok" };
}

/** Bytes the single largest buffer needs per element. */
export function largestBufferBytesPerElement(): number {
  return Math.max(
    BUFFER_BYTES_PER_ELEMENT.edof,
    BUFFER_BYTES_PER_ELEMENT.partial,
    BUFFER_BYTES_PER_ELEMENT.incident,
    BUFFER_BYTES_PER_ELEMENT.factors + BYTES_PER_ELEMENT_FIELD,
    BYTES_PER_ELEMENT_FIELD,
  );
}

export interface DeviceReport {
  tool: typeof TOOL;
  schema: typeof REPORT_SCHEMA;
  kind: "device-probe";
  timestamp: string;
  userAgent: string;
  adapter: AdapterInfo;
  isFallbackAdapter: boolean;
  features: string[];
  limits: DeviceLimits;
  capacity: Capacity;
}

export type ProbeErrorCode = "no-webgpu" | "no-adapter" | "device-failed";

/**
 * The GPU device was lost mid-run (driver reset, tab evicted, adapter removed).
 * Carries the WebGPU reason so the UI can tell the user what happened instead
 * of surfacing whatever opaque error the pending operation happened to throw.
 */
export class DeviceLostError extends Error {
  readonly reason: string;
  constructor(reason: string) {
    super(`GPU device lost: ${reason}. Re-run the optimization to try again.`);
    this.name = "DeviceLostError";
    this.reason = reason;
  }
}

const lostDevices = new WeakMap<GPUDevice, GPUDeviceLostInfo>();

/**
 * Start observing `device.lost`. The promise resolves once, when the device
 * goes away; from then on `deviceLostInfo(device)` returns the reason and
 * `assertDeviceAlive(device)` throws `DeviceLostError`.
 *
 * Safe to call on a fake device without a `lost` property (the unit tests).
 */
export function watchDeviceLoss(
  device: GPUDevice,
  onLost?: (info: GPUDeviceLostInfo) => void,
): void {
  const lost = (device as { lost?: Promise<GPUDeviceLostInfo> }).lost;
  if (!lost || typeof lost.then !== "function") return;
  void lost.then((info) => {
    lostDevices.set(device, info);
    onLost?.(info);
  });
}

/** The reason the device was lost, or undefined while it is alive. */
export function deviceLostInfo(device: GPUDevice): GPUDeviceLostInfo | undefined {
  return lostDevices.get(device);
}

/** Throw `DeviceLostError` if `device` has been lost. */
export function assertDeviceAlive(device: GPUDevice): void {
  const info = lostDevices.get(device);
  if (info) throw new DeviceLostError(info.reason);
}

export interface ProbeFailure {
  code: ProbeErrorCode;
  message: string;
}

export type ProbeResult = { ok: true; report: DeviceReport } & ProbeSuccess;
interface ProbeSuccess {
  adapter: GPUAdapter;
  device: GPUDevice;
}

const EMPTY_ADAPTER: AdapterInfo = { vendor: "", architecture: "", device: "", description: "" };

/**
 * Pure: raw limits -> the capacity numbers quoted in the UI and the gate doc.
 *
 * `approxMaxElements` is the largest design whose *biggest single buffer* fits
 * in one binding - that is the hard per-buffer limit, and the number the
 * probe has always reported. It is not the practical limit: a run keeps ~380 B
 * per element resident (see `residentBytesPerElement`), so the working set is
 * what a real solve runs into. `millionElementSolveBytes` makes that visible.
 */
export function deriveCapacity(limits: DeviceLimits): Capacity {
  const bytes = limits.maxStorageBufferBindingSize ?? 0;
  const largestPerElement = largestBufferBytesPerElement();
  const residentPerElement = residentBytesPerElement();
  const approxMaxElements = bytes > 0 ? Math.floor(bytes / largestPerElement) : 0;
  const slots = limits.maxStorageBuffersPerShaderStage ?? 0;
  // The slot budget caps how many buffers one stage can bind; it cannot raise
  // the per-binding byte ceiling. A device with fewer slots than the busiest
  // stage needs cannot run the shipped CG at all, which is reported as 0.
  const slotsUsable = slots >= MAX_STORAGE_BINDINGS;
  const approxMaxElementsBySlots = slotsUsable
    ? approxMaxElements
    : slots > 0 && bytes > 0
      ? Math.floor((slots * bytes) / (largestPerElement * MAX_STORAGE_BINDINGS))
      : 0;
  let limitedBy: Capacity["limitedBy"] = "unknown";
  if (bytes > 0 && slots > 0) {
    limitedBy = approxMaxElementsBySlots < approxMaxElements ? "binding-slots" : "binding-size";
  }
  const millionSolveBytes = MILLION_ELEMENTS * residentPerElement;
  // A 1M-element solve needs every buffer to fit one binding AND the working
  // set to fit the assumed memory floor (WebGPU exposes no VRAM figure).
  const millionElementSolveFits =
    millionSolveBytes <= bytes && millionSolveBytes <= ASSUMED_MIN_VRAM_BYTES;
  return {
    float32PerBinding: Math.floor(bytes / 4),
    largestBufferBytesPerElement: largestPerElement,
    residentBytesPerElement: residentPerElement,
    approxMaxDof: approxMaxElements * 3,
    approxMaxElements,
    approxMaxGridSide: Math.max(0, Math.floor(Math.cbrt(approxMaxElements))),
    millionElementSolveBytes: millionSolveBytes,
    millionElementSolveFits,
    storageBindingsPerStage: slots,
    approxMaxElementsBySlots,
    limitedBy,
  };
}

function readLimits(limits: GPUSupportedLimits): DeviceLimits {
  const raw = limits as unknown as Record<string, unknown>;
  const out: DeviceLimits = {};
  for (const key of LIMIT_KEYS) {
    const value = raw[key];
    if (typeof value === "number" && Number.isFinite(value)) out[key] = value;
  }
  return out;
}

function readAdapterInfo(adapter: GPUAdapter): AdapterInfo {
  // `adapter.info` is recent; older builds expose nothing useful.
  const info = (adapter as { info?: Partial<AdapterInfo> }).info;
  if (!info) return { ...EMPTY_ADAPTER };
  return {
    vendor: info.vendor ?? "",
    architecture: info.architecture ?? "",
    device: info.device ?? "",
    description: info.description ?? "",
  };
}

/** Pure: compose a report. Separate from the async probe so it can be tested. */
export function buildDeviceReport(input: {
  adapter: AdapterInfo;
  isFallbackAdapter: boolean;
  features: Iterable<string>;
  limits: DeviceLimits;
  userAgent: string;
  timestamp?: string;
}): DeviceReport {
  return {
    tool: TOOL,
    schema: REPORT_SCHEMA,
    kind: "device-probe",
    timestamp: input.timestamp ?? new Date().toISOString(),
    userAgent: input.userAgent,
    adapter: input.adapter,
    isFallbackAdapter: input.isFallbackAdapter,
    features: [...input.features].sort(),
    limits: input.limits,
    capacity: deriveCapacity(input.limits),
  };
}

export function describeProbeFailure(failure: ProbeFailure): string {
  switch (failure.code) {
    case "no-webgpu":
      return "This browser does not expose navigator.gpu. Neravox needs Chrome or Edge 113+, or Safari 26+ with WebGPU enabled.";
    case "no-adapter":
      return "WebGPU is present but no adapter was returned. On Linux, try a browser build with Vulkan enabled; in a VM, enable 3D acceleration.";
    case "device-failed":
      return "An adapter was found but a device could not be created. Another tab may be holding the GPU, or the driver rejected the requested limits.";
  }
}

export function describeAdapter(adapter: AdapterInfo): string {
  const core = [adapter.vendor, adapter.architecture, adapter.device]
    .map((s) => s.trim())
    .filter(Boolean);
  const description = adapter.description.trim();

  // Drivers often repeat the vendor and device in `description`. Append it only
  // when it contributes a word the structured fields do not already have.
  const known = new Set(
    core
      .join(" ")
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter(Boolean),
  );
  const addsInformation = description
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .some((word) => !known.has(word.toLowerCase()));

  const parts =
    description && (core.length === 0 || addsInformation) ? [...core, description] : core;
  return parts.length > 0 ? [...new Set(parts)].join(" · ") : "unnamed adapter";
}

/**
 * Request an adapter and a device, asking for the largest buffers the adapter
 * advertises. Falls back to default limits if that request is refused, and
 * falls back to a non-high-performance adapter if the first request is null.
 */
export async function probeDevice(
  options: { powerPreference?: GPUPowerPreference } = {},
): Promise<ProbeResult | (ProbeFailure & { ok: false })> {
  if (typeof navigator === "undefined" || !("gpu" in navigator) || !navigator.gpu) {
    return { ok: false, code: "no-webgpu", message: "navigator.gpu is not available." };
  }

  let adapter: GPUAdapter | null;
  try {
    adapter = await navigator.gpu.requestAdapter({
      powerPreference: options.powerPreference ?? "high-performance",
    });
    if (!adapter) adapter = await navigator.gpu.requestAdapter();
  } catch (error) {
    return { ok: false, code: "no-adapter", message: String(error) };
  }
  if (!adapter) {
    return { ok: false, code: "no-adapter", message: "requestAdapter() resolved to null." };
  }

  let device: GPUDevice;
  try {
    device = await adapter.requestDevice({
      requiredLimits: {
        maxStorageBufferBindingSize: adapter.limits.maxStorageBufferBindingSize,
        maxBufferSize: adapter.limits.maxBufferSize,
      },
    });
  } catch {
    try {
      device = await adapter.requestDevice();
    } catch (error) {
      return { ok: false, code: "device-failed", message: String(error) };
    }
  }

  const report = buildDeviceReport({
    adapter: readAdapterInfo(adapter),
    // `isFallbackAdapter` is newer than the bundled @webgpu/types.
    isFallbackAdapter: (adapter as { isFallbackAdapter?: boolean }).isFallbackAdapter ?? false,
    features: device.features,
    limits: readLimits(device.limits),
    userAgent: navigator.userAgent,
  });

  // Observe loss from the moment the device exists: a driver reset mid-run
  // otherwise surfaces as an arbitrary rejected promise, not "GPU lost".
  watchDeviceLoss(device);

  return { ok: true, report, adapter, device };
}
