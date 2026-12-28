// Static compilation of the Vercel function entry point, without runtime env or DB requests.
// This does not reproduce Vercel's private project settings or deployment packaging.
import { isBuiltin } from "node:module";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const { dependencies } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const result = await build({
  absWorkingDir: fileURLToPath(new URL("..", import.meta.url)),
  entryPoints: ["api/index.ts"],
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  packages: "external",
  write: false,
  metafile: true,
  logLevel: "warning",
});
const externals = new Set();
for (const output of Object.values(result.metafile.outputs)) {
  for (const entry of output.imports) {
    if (!entry.external || isBuiltin(entry.path)) continue;
    const parts = entry.path.split("/");
    const pkg = parts[0].startsWith("@") ? parts.slice(0, 2).join("/") : parts[0];
    if (!Object.hasOwn(dependencies, pkg)) {
      throw new Error(`API runtime package '${pkg}' must be declared in dependencies.`);
    }
    externals.add(pkg);
  }
}
console.log(`API bundle valid (${result.outputFiles[0].contents.length} bytes, ${externals.size} declared runtime packages); no API invoked.`);
