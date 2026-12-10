import { defineConfig, type UserConfig } from "tsdown";

/** FiveM loads one file per side: every import is bundled in. */
const shared: UserConfig = {
  outDir: "dist",
  clean: false,
  outExtensions: () => ({ js: ".js" }),
  outputOptions: { entryFileNames: "[name].js" },
  deps: { alwaysBundle: [/.*/], onlyBundle: false },
};

export default defineConfig([
  {
    ...shared,
    name: "client",
    entry: { client: "./resource/client/index.ts" },
    tsconfig: "./resource/client/tsconfig.json",
    platform: "browser",
    target: "es2023",
    format: "iife",
    minify: true,
  },
  {
    ...shared,
    name: "server",
    entry: { server: "./resource/server/index.ts" },
    tsconfig: "./resource/server/tsconfig.json",
    platform: "node",
    // The manifest asks for Node 22 (Enhanced runs a newer one)
    target: "node22",
    format: "cjs",
    // Names and lines stay, so FXServer's error lines stay readable without a map.
    minify: {
      compress: true,
      mangle: false,
      codegen: { removeWhitespace: false },
    },
    outputOptions: {
      ...shared.outputOptions,
      // FXServer wraps server scripts in CommonJS; its `exports` parameter hides FiveM's `exports` function.
      banner: "exports = globalThis.exports;",
      comments: false,
    },
  },
]);
