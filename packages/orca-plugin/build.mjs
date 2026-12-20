import { mkdir, readFile, writeFile } from "node:fs/promises";
import { build } from "esbuild";

const output = new URL("../../plugins/small-dot-bridge/", import.meta.url);
const manifest = JSON.parse(
  await readFile(new URL("./orca-plugin.json", import.meta.url), "utf8")
);
await mkdir(output, { recursive: true });
await build({
  entryPoints: [manifest.main],
  bundle: true,
  platform: "node",
  format: "esm",
  minify: true,
  legalComments: "eof",
  alias: { "@small-dot/protocol": "../protocol/src/index.ts" },
  banner: {
    js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);',
  },
  outfile: "../../plugins/small-dot-bridge/worker.mjs",
});
await writeFile(
  new URL("orca-plugin.json", output),
  JSON.stringify({ ...manifest, main: "worker.mjs" }, null, 2) + "\n"
);
