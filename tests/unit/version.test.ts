import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { APP_VERSION } from "../../src/config.ts";

const pkg = JSON.parse(readFileSync(path.resolve(process.cwd(), "package.json"), "utf8")) as {
  version: string;
};

describe("version", () => {
  it("the Node fallback matches package.json", () => {
    // The browser build injects __APP_VERSION__ from package.json via Vite;
    // under Node the literal in src/config.ts is used. If this fails, the
    // release was bumped in one place and not the other.
    expect(APP_VERSION).toBe(pkg.version);
  });

  it("is a plain semver triple", () => {
    expect(APP_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
  });
});
