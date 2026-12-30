import { describe, expect, it } from "vitest";
import {
  BYTES_PER_ELEMENT_FIELD,
  MAX_STORAGE_BINDINGS,
  LIMIT_KEYS,
  buildDeviceReport,
  deriveCapacity,
  describeAdapter,
  describeProbeFailure,
  type AdapterInfo,
} from "../../src/gpu/device";

const GIB = 1024 ** 3;

describe("deriveCapacity", () => {
  it("turns a 2 GiB binding into the expected element budget", () => {
    const bytes = 2 * GIB;
    const capacity = deriveCapacity({ maxStorageBufferBindingSize: bytes });
    const elements = Math.floor(bytes / BYTES_PER_ELEMENT_FIELD);
    expect(capacity.float32PerBinding).toBe(bytes / 4);
    expect(capacity.approxMaxElements).toBe(elements);
    expect(capacity.approxMaxDof).toBe(elements * 3);
    expect(capacity.approxMaxGridSide).toBe(Math.floor(Math.cbrt(elements)));
    expect(capacity.millionElementFieldFits).toBe(true);
  });

  it("rejects a 1M-element field on a binding that cannot hold one", () => {
    const capacity = deriveCapacity({ maxStorageBufferBindingSize: 8_000_000 });
    expect(capacity.approxMaxElements).toBe(Math.floor(8_000_000 / 12));
    expect(capacity.approxMaxGridSide).toBeLessThan(100);
    expect(capacity.millionElementFieldFits).toBe(false);
  });

  it("is defined but empty when the limit is missing", () => {
    const capacity = deriveCapacity({});
    expect(capacity.approxMaxElements).toBe(0);
    expect(capacity.approxMaxGridSide).toBe(0);
    expect(capacity.millionElementFieldFits).toBe(false);
    expect(capacity.limitedBy).toBe("unknown");
  });

  it("models the storage-buffer slot budget, not just bytes (D13)", () => {
    // The first real probe: AMD RDNA-2, 2 GiB per binding, 8 storage buffers
    // per shader stage, 4 bind groups. The busiest stage (`pcg/init`) binds six
    // 12-byte fields: 8 slots * 2 GiB / (12 * 6) = 238.6M elements, above the
    // 178.9M byte ceiling - so on this device the byte budget is what binds.
    // The slot number is still reported, because on a device with fewer slots
    // it is the smaller of the two.
    const bytes = 2147483644;
    const capacity = deriveCapacity({
      maxStorageBufferBindingSize: bytes,
      maxStorageBuffersPerShaderStage: 8,
      maxBindGroups: 4,
    });
    const byBytes = Math.floor(bytes / BYTES_PER_ELEMENT_FIELD);
    const bySlots = Math.floor((8 * bytes) / (BYTES_PER_ELEMENT_FIELD * MAX_STORAGE_BINDINGS));
    expect(capacity.approxMaxElements).toBe(byBytes);
    expect(capacity.storageBindingsPerStage).toBe(8);
    expect(capacity.approxMaxElementsBySlots).toBe(bySlots);
    expect(bySlots).toBeGreaterThan(byBytes);
    expect(capacity.limitedBy).toBe("binding-size");

    // Four slots is the point where the slot budget becomes the ceiling.
    const narrow = deriveCapacity({
      maxStorageBufferBindingSize: bytes,
      maxStorageBuffersPerShaderStage: 4,
    });
    expect(narrow.approxMaxElementsBySlots).toBeLessThan(byBytes);
    expect(narrow.limitedBy).toBe("binding-slots");
  });

  it("reports bytes as the binding limit when slots are generous", () => {
    const capacity = deriveCapacity({
      maxStorageBufferBindingSize: 100_000_000,
      maxStorageBuffersPerShaderStage: 64,
    });
    expect(capacity.limitedBy).toBe("binding-size");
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
    expect(report.capacity.approxMaxElements).toBe(Math.floor((512 * 1024 ** 2) / 12));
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
