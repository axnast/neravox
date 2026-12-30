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

/** Elements assumed when quoting whether a 1M-element field fits. */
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
 * shipped kernels (kapply/compute and pcg/updateX bind five).
 */
export const MAX_STORAGE_BINDINGS = 6;

export interface Capacity {
  /** f32 values that fit in one storage-buffer binding. */
  float32PerBinding: number;
  /** Approximate free DOFs one binding can hold. */
  approxMaxDof: number;
  approxMaxElements: number;
  approxMaxGridSide: number;
  millionElementFieldBytes: number;
  millionElementFieldFits: boolean;
  /** Storage-buffer bindings one shader stage can see (0 when unreported). */
  storageBindingsPerStage: number;
  /**
   * Elements supported by the slot budget if the fields are packed: every
   * binding may hold up to `maxStorageBufferBindingSize`, and the busiest stage
   * binds `MAX_STORAGE_BINDINGS` of them.
   */
  approxMaxElementsBySlots: number;
  /**
   * Which limit sets the ceiling. D13 measured 8 storage buffers per stage and
   * 4 bind groups on RDNA-2, so buffer *count* can bind before bytes do.
   */
  limitedBy: "binding-size" | "binding-slots" | "unknown";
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

/** Pure: raw limits -> the capacity numbers quoted in the UI and the gate doc. */
export function deriveCapacity(limits: DeviceLimits): Capacity {
  const bytes = limits.maxStorageBufferBindingSize ?? 0;
  const approxMaxElements = Math.floor(bytes / BYTES_PER_ELEMENT_FIELD);
  const million = MILLION_ELEMENTS * BYTES_PER_ELEMENT_FIELD;
  const slots = limits.maxStorageBuffersPerShaderStage ?? 0;
  const approxMaxElementsBySlots =
    slots > 0 && bytes > 0
      ? Math.floor((slots * bytes) / (BYTES_PER_ELEMENT_FIELD * MAX_STORAGE_BINDINGS))
      : 0;
  let limitedBy: Capacity["limitedBy"] = "unknown";
  if (bytes > 0 && slots > 0) {
    limitedBy = approxMaxElementsBySlots < approxMaxElements ? "binding-slots" : "binding-size";
  }
  return {
    float32PerBinding: Math.floor(bytes / 4),
    approxMaxDof: approxMaxElements * 3,
    approxMaxElements,
    approxMaxGridSide: Math.max(0, Math.floor(Math.cbrt(approxMaxElements))),
    millionElementFieldBytes: million,
    millionElementFieldFits: million <= bytes,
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

  return { ok: true, report, adapter, device };
}
