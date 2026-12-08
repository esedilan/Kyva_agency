// Client bundle for the space.
//
// Bundling is owned by the SDK so every space produces an identical
// production-mode React bundle. See @hatch/space-sdk/build for the
// canonical Bun.build() configuration (entrypoint, outdir, NODE_ENV
// define, asset naming, tailwind plugin).

import { copyFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildClient } from "@hatch/space-sdk/build";

await buildClient();

// Vercel serves ONLY client/dist as the deployment's static root, so
// the public SEO files that live in public/ (robots, sitemap and the
// social image referenced by the meta tags) must be copied into the
// bundle output — otherwise /robots.txt, /sitemap.xml and
// /og-image.jpg would fall through to the SPA rewrite in production.
const here = dirname(fileURLToPath(import.meta.url));
for (const name of ["robots.txt", "sitemap.xml", "og-image.jpg"]) {
  const src = join(here, "..", "public", name);
  if (existsSync(src)) copyFileSync(src, join(here, "dist", name));
}
