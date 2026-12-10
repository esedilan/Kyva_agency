// LOCAL VERIFICATION-ONLY client build.
// Replicates @hatch/space-sdk buildClient() config byte-for-byte in spirit
// (same Bun.build options, same asset re-prefix, same pdfjs copy, same
// public-file copies from client/build.mjs) to produce the exact production
// bundle of the 8579d84d source for SANDBOX RENDERING ONLY.
// This is NOT an artifact build: nothing is published, migrated, or
// registered; the output lives only in this scratch dir.
import { cp, readFile, rm, stat } from "node:fs/promises";
import { copyFileSync, existsSync } from "node:fs";
import { basename, join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import tailwindPlugin from "bun-plugin-tailwind";
import { SCHEMA_INPUT_LIMITS_VERSION } from "./node_modules/@hatch/space-sdk/dist/input-limits-version.js";
import { makePublicAssetUrlsAbsolute } from "./client/public-asset-urls.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const OUTDIR = "./client/dist";
const PDFJS_ASSET_ROOT = "./assets/pdfjs/";
const PLAIN_FIELDS_IMPORT = "hatch-plain-fields-import";
const sdkDir = join(HERE, "node_modules", "@hatch", "space-sdk", "dist");
const sdkModule = (file) => JSON.stringify(join(sdkDir, file));

const plainFieldsImport = {
  name: PLAIN_FIELDS_IMPORT,
  setup(build) {
    build.onResolve({ filter: /^@hatch\/space-sdk\/fields$/ }, ({ path }) => ({ path, namespace: PLAIN_FIELDS_IMPORT }));
    build.onLoad({ filter: /.*/, namespace: PLAIN_FIELDS_IMPORT }, () => ({
      contents: `import { actionFieldsOrNull } from ${sdkModule("fields-plain-import.js")} with { type: "macro" };\nimport { actionFields as reader } from ${sdkModule("fields.js")};\nexport * from ${sdkModule("fields.js")};\nexport const actionFields = () => actionFieldsOrNull() ?? reader();`,
      loader: "js",
    }));
  },
};

await rm(OUTDIR, { force: true, recursive: true });
const declared = await readFile("./space.json", "utf8").then((t) => JSON.parse(t).platformVersion).catch(() => undefined);
const actionsLoaded = typeof declared === "number" && declared >= SCHEMA_INPUT_LIMITS_VERSION &&
  (await stat("./client/src").then((e) => e.isDirectory(), () => false));
console.log("platformVersion:", declared, "actionsLoaded:", actionsLoaded);

const result = await Bun.build({
  entrypoints: ["./client/index.html"],
  outdir: OUTDIR,
  minify: true,
  define: {
    "process.env.NODE_ENV": JSON.stringify("production"),
    __HATCH_SPACE_PLATFORM_VERSION__: JSON.stringify(typeof declared === "number" ? declared : 0),
  },
  naming: { asset: "assets/[name]-[hash].[ext]", chunk: "assets/[name]-[hash].[ext]", entry: "[name].[ext]" },
  plugins: actionsLoaded ? [plainFieldsImport, tailwindPlugin] : [tailwindPlugin],
});
if (!result.success) { for (const log of result.logs) console.error(log); throw new Error("build failed"); }

const assetFiles = result.outputs.filter((o) => o.kind === "asset").map((o) => basename(o.path));
let needsPdfjsAssets = false;
for (const output of result.outputs) {
  if (!/\.(js|css|html)$/.test(output.path)) continue;
  let text = await output.text();
  needsPdfjsAssets ||= text.includes(PDFJS_ASSET_ROOT);
  let changed = false;
  for (const name of assetFiles) {
    const bare = `./${name}`;
    if (text.includes(bare)) { text = text.split(bare).join(`./assets/${name}`); changed = true; }
  }
  if (changed) await Bun.write(output.path, text);
}
if (needsPdfjsAssets) await cp(join(sdkDir, "pdfjs-assets"), join(OUTDIR, "assets", "pdfjs"), { recursive: true });

// public files (from client/build.mjs)
for (const name of ["robots.txt","sitemap.xml","og-image.jpg","favicon.ico","favicon.svg","favicon-16x16.png","favicon-32x32.png","favicon-48x48.png","apple-touch-icon.png","icon-192.png","icon-512.png","site.webmanifest"]) {
  const src = join(HERE, "public", name);
  if (existsSync(src)) copyFileSync(src, join(HERE, "client", "dist", name));
}
// sw.js + deep-link fix, exactly as client/build.mjs does for the public
// deployment (KYVA_PUBLIC_DEPLOY=1, set by vercel.json): without this the
// local bundle would NOT be the bundle Vercel ships, and the deep-link
// verification below would test the wrong thing.
if (process.env.KYVA_PUBLIC_DEPLOY === "1") {
  const swSrc = join(HERE, "public", "sw.js");
  if (existsSync(swSrc)) copyFileSync(swSrc, join(HERE, "client", "dist", "sw.js"));
  const report = makePublicAssetUrlsAbsolute(join(HERE, "client", "dist"));
  for (const { file, replacements } of report) {
    console.log(`public-asset-urls: ${file}: ${replacements} relative URL(s) -> root-absolute`);
  }
}
console.log("build ok");
