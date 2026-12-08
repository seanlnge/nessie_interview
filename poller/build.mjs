import { build } from "esbuild";

await build({
  entryPoints: ["src/index.ts"],
  outfile: "dist/index.mjs",
  bundle: true,
  platform: "node",
  target: "node22",
  format: "esm",
  // pg optionally requires pg-native; we never use it.
  external: ["pg-native"],
  loader: { ".sql": "text" },
  // pg is CommonJS and calls require() on node builtins. In an ESM bundle
  // esbuild's require shim throws for those, so provide a real require.
  banner: {
    js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);",
  },
  logLevel: "info",
});
