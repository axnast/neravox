import { describe, expect, it } from "vitest";
import {
  ASSUMED_MIN_VRAM_BYTES,
  BUFFER_BYTES_PER_ELEMENT,
  BYTES_PER_ELEMENT_FIELD,
  MAX_STORAGE_BINDINGS,
  RESIDENT_DOF_FIELDS,
  LIMIT_KEYS,
  buildDeviceReport,
  deriveCapacity,
  describeAdapter,
  describeProbeFailure,
  gridFit,
  largestBufferBytesPerElement,
  residentBytesPerElement,
  type AdapterInfo,
} from "../../src/gpu/device";

const GIB = 1024 ** 3;
/** The committed RDNA-2 probe record (`bench/results/2026-12-01T...-device.json`). */
const RDNA2 = {
  maxStorageBufferBindingSize: 2147483644,
  maxBufferSize: 2147483648,
  maxStorageBuffersPerShaderStage: 8,
  maxBindGroups: 4,
  maxComputeInvocationsPerWorkgroup: 256,
} as const;

describe("deriveCapacity", () => {
  it("sizes the ceiling from the largest buffer, not from a nodal field", () => {
    const bytes = 2 * GIB;
    const capacity = deriveCapacity({ maxStorageBufferBindingSize: bytes });
    // The biggest buffer is the 24-f32 gather scratch, not a 12-byte field.
    expect(BUFFER_BYTES_PER_ELEMENT.partial).toBe(96);
    expect(capacity.largestBufferBytesPerElement).toBe(96);
    const elements = Math.floor(bytes / 96);
    expect(capacity.float32PerBinding).toBe(bytes / 4);
    expect(capacity.approxMaxElements).toBe(elements);
    expect(capacity.approxMaxDof).toBe(elements * 3);
    expect(capacity.approxMaxGridSide).toBe(Math.floor(Math.cbrt(elements)));
  });

  it("separates the resident working set from the one-buffer ceiling", () => {
    // edof 96 B + partial 96 B + incident 64 B + factors 4 B + ten 12-byte
    // nodal fields = 380 B per element. A model that quotes 12 B/element is
    // wrong by 31x.
    const resident = residentBytesPerElement();
    expect(resident).toBe(96 + 96 + 64 + 4 + RESIDENT_DOF_FIELDS * BYTES_PER_ELEMENT_FIELD);
    expect(resident).toBe(380);
    expect(resident).toBeGreaterThan(30 * BYTES_PER_ELEMENT_FIELD);
    const capacity = deriveCapacity(RDNA2);
    expect(capacity.residentBytesPerElement).toBe(resident);
    expect(capacity.millionElementSolveBytes).toBe(380_000_000);
  });

  it("reports the real RDNA-2 numbers instead of the 0.2.0 model's 178.9M", () => {
    const capacity = deriveCapacity(RDNA2);
    // 2147483644 / 96 = 22.4M elements whose largest buffer fits one binding.
    // The 0.2.0 model said 178.9M because it divided by 12 bytes.
    expect(capacity.approxMaxElements).toBe(Math.floor(2147483644 / 96));
    expect(capacity.approxMaxElements).toBeLessThan(23_000_000);
    expect(capacity.approxMaxGridSide).toBe(281);
    expect(capacity.millionElementSolveFits).toBe(true);
  });

  it("refuses to claim capacity on a device without enough slots", () => {
    // 4 slots cannot bind `pcg/init` (six buffers), so the shipped CG cannot
    // run at all - report 0 rather than a number derived from 4 slots.
    const narrow = deriveCapacity({ ...RDNA2, maxStorageBuffersPerShaderStage: 4 });
    expect(narrow.approxMaxElementsBySlots).toBeLessThan(narrow.approxMaxElements);
    expect(narrow.limitedBy).toBe("binding-slots");
    const none = deriveCapacity({ ...RDNA2, maxStorageBuffersPerShaderStage: 0 });
    expect(none.approxMaxElementsBySlots).toBe(0);
    expect(none.limitedBy).toBe("unknown");
  });

  it("keeps the slot budget from ever raising the byte ceiling", () => {
    // 8 slots >= 6 needed: the slot budget can't lift the per-binding limit,
    // so both numbers agree and bytes are what binds.
    const capacity = deriveCapacity(RDNA2);
    expect(capacity.storageBindingsPerStage).toBe(8);
    expect(capacity.approxMaxElementsBySlots).toBe(capacity.approxMaxElements);
    expect(capacity.limitedBy).toBe("binding-size");
  });

  it("rejects a 1M-element solve on a binding that cannot hold one buffer", () => {
    const capacity = deriveCapacity({ maxStorageBufferBindingSize: 8_000_000 });
    expect(capacity.approxMaxElements).toBe(Math.floor(8_000_000 / 96));
    expect(capacity.approxMaxGridSide).toBeLessThan(100);
    expect(capacity.millionElementSolveFits).toBe(false);
  });

  it("rejects a 1M-element solve when the working set exceeds the memory floor", () => {
    // A binding large enough for one buffer but a platform that cannot hold
    // 380 MB of working set: 1M elements fail the memory test, not the
    // binding test.
    const tight = deriveCapacity({
      maxStorageBufferBindingSize: 400_000_000,
      maxStorageBuffersPerShaderStage: 8,
    });
    expect(tight.millionElementSolveBytes).toBe(380_000_000);
    expect(tight.millionElementSolveFits).toBe(380_000_000 <= ASSUMED_MIN_VRAM_BYTES);
  });

  it("is defined but empty when the limit is missing", () => {
    const capacity = deriveCapacity({});
    expect(capacity.approxMaxElements).toBe(0);
    expect(capacity.approxMaxGridSide).toBe(0);
    expect(capacity.millionElementSolveFits).toBe(false);
    expect(capacity.limitedBy).toBe("unknown");
  });

  it("agrees with the buffers the GPU code actually allocates", () => {
    // Drift guard: these constants describe `GpuOperator` and `GpuPcg`. If a
    // buffer is added there, this fails instead of the capacity model silently
    // under-reporting by another factor of two.
    expect(MAX_STORAGE_BINDINGS).toBe(6); // pcg/init: b, diag, x, r, z, p
    expect(BUFFER_BYTES_PER_ELEMENT.edof).toBe(24 * 4);
    expect(BUFFER_BYTES_PER_ELEMENT.partial).toBe(24 * 4);
    expect(BUFFER_BYTES_PER_ELEMENT.incident).toBe(16 * 4);
    // operator: u, y, diag, fixedMask; solver: b, x, r, z, p, q.
    expect(RESIDENT_DOF_FIELDS).toBe(10);
    expect(largestBufferBytesPerElement()).toBe(BUFFER_BYTES_PER_ELEMENT.partial);
  });
});

describe("buildDeviceReport", () => {
  const adapter: AdapterInfo = {
    vendor: "Test",
    architecture: "Arch",
    device: "Device",
    description: "",
  };

  it("stamps the schema and sorts features for a stable diff", () => {
    const report = buildDeviceReport({
      adapter,
      isFallbackAdapter: false,
      features: ["b-feature", "a-feature"],
      limits: { maxStorageBufferBindingSize: 512 * 1024 ** 2 },
      userAgent: "test-agent",
      timestamp: "2026-12-01T00:00:00.000Z",
    });
    expect(report.tool).toBe("neravox");
    expect(report.schema).toBe(1);
    expect(report.kind).toBe("device-probe");
    expect(report.timestamp).toBe("2026-12-01T00:00:00.000Z");
    expect(report.features).toEqual(["a-feature", "b-feature"]);
    expect(report.capacity.approxMaxElements).toBe(
      Math.floor((512 * 1024 ** 2) / largestBufferBytesPerElement()),
    );
  });

  it("produces a serialisable record with no undefined fields", () => {
    const report = buildDeviceReport({
      adapter,
      isFallbackAdapter: false,
      features: [],
      limits: {},
      userAgent: "test-agent",
    });
    expect(JSON.parse(JSON.stringify(report))).toEqual(report);
  });
});

describe("describeAdapter", () => {
  it("collapses a description that repeats vendor and device", () => {
    expect(
      describeAdapter({
        vendor: "NVIDIA",
        architecture: "Ada",
        device: "RTX 4060",
        description: "NVIDIA Ada RTX 4060",
      }),
    ).toBe("NVIDIA · Ada · RTX 4060");
  });

  it("names the unknown case instead of printing punctuation", () => {
    expect(describeAdapter({ vendor: "", architecture: "", device: "", description: "" })).toBe(
      "unnamed adapter",
    );
  });

  it("falls back to the description when the structured fields are empty", () => {
    expect(
      describeAdapter({ vendor: "", architecture: "", device: "", description: "Apple M2 Pro" }),
    ).toBe("Apple M2 Pro");
  });

  it("keeps a description that carries information the fields do not", () => {
    expect(
      describeAdapter({
        vendor: "Google Inc.",
        architecture: "",
        device: "",
        description: "ANGLE (NVIDIA GeForce RTX 4060 Direct3D11)",
      }),
    ).toBe("Google Inc. · ANGLE (NVIDIA GeForce RTX 4060 Direct3D11)");
  });
});

describe("gridFit", () => {
  const capacity = deriveCapacity(RDNA2);

  it("accepts the gate grid and the quick grid on RDNA-2", () => {
    expect(gridFit(32 * 16 * 16, capacity)).toEqual({ fits: true, reason: "ok" });
    expect(gridFit(16 * 8 * 8, capacity)).toEqual({ fits: true, reason: "ok" });
    expect(gridFit(48 * 24 * 24, capacity)).toEqual({ fits: true, reason: "ok" });
  });

  it("names the buffer ceiling when one buffer is too big", () => {
    // 512 MiB binding / 96 B = 5.59M elements. 200^3 = 8M is over it.
    const small = deriveCapacity({ maxStorageBufferBindingSize: 512 * 1024 ** 2 });
    expect(gridFit(200 ** 3, small)).toEqual({ fits: false, reason: "buffer" });
  });

  it("names memory when the working set exceeds the modelled floor", () => {
    // A generous binding but a tiny modelled memory floor: 380 B * 8M = 3.04 GB
    // is above 1 GiB even though the 96 B buffer fits the 1 GiB binding.
    const narrow = deriveCapacity({ maxStorageBufferBindingSize: 1024 ** 3 });
    expect(gridFit(200 ** 3, narrow)).toEqual({ fits: false, reason: "memory" });
  });

  it("refuses to guess when the device reported nothing", () => {
    expect(gridFit(1, deriveCapacity({}))).toEqual({ fits: false, reason: "unknown" });
  });

  it("agrees with the 1M-element verdict", () => {
    // 100^3 = 1M elements: same answer from both paths.
    expect(gridFit(1_000_000, capacity).fits).toBe(capacity.millionElementSolveFits);
  });
});

describe("describeProbeFailure", () => {
  it("has a distinct, actionable message for every failure code", () => {
    const messages = (["no-webgpu", "no-adapter", "device-failed"] as const).map((code) =>
      describeProbeFailure({ code, message: "" }),
    );
    expect(new Set(messages).size).toBe(3);
    for (const message of messages) expect(message.length).toBeGreaterThan(40);
  });

  it("points at a supported browser when WebGPU is missing", () => {
    expect(describeProbeFailure({ code: "no-webgpu", message: "" })).toMatch(/Chrome|Edge/);
  });
});

describe("limit keys", () => {
  it("are unique and cover both buffer limits", () => {
    expect(new Set(LIMIT_KEYS).size).toBe(LIMIT_KEYS.length);
    expect(LIMIT_KEYS).toContain("maxStorageBufferBindingSize");
    expect(LIMIT_KEYS).toContain("maxBufferSize");
  });
});
