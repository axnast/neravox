/** Project-wide constants. One place to fix links and names. */

declare const __APP_VERSION__: string | undefined;

export const APP_NAME = "Neravox";
export const APP_TAGLINE = "Find the stiffest material layout inside a box.";
export const REPO_URL = "https://github.com/axnast/neravox";
export const COMMERCIAL_EMAIL = "kamalsushanta@gmail.com";
export const COMMERCIAL_MAILTO =
  "mailto:kamalsushanta@gmail.com?subject=Neravox%20commercial%20license";

/**
 * The published version. Injected from `package.json` by `vite.config.ts` at
 * build time, so the footer cannot disagree with the release. Under Node (the
 * test and script runs) the define does not exist; the literal is the fallback
 * that `tests/unit/version.test.ts` keeps in step with package.json.
 */
export const APP_VERSION: string = typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : "0.2.0";
