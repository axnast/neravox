import { readFileSync } from "node:fs";
import { defineConfig } from "vite";

const pkg = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")) as {
  version: string;
};

export default defineConfig({
  // Relative asset URLs work both for local preview and for the GitHub Pages
  // subpath deployment (https://axnast.github.io/neravox/).
  base: "./",
  define: {
    // One source of truth for the version: package.json. Compiled in, so the
    // footer cannot drift from what was published.
    __APP_VERSION__: JSON.stringify(pkg.version),
  },
});
