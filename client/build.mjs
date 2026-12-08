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
// the public SEO files that live in public/ (robots, sitemap, the
// social image referenced by the meta tags, and the favicon set +
// web manifest linked from index.html) must be copied into the bundle
// output — otherwise /robots.txt, /sitemap.xml, /og-image.jpg and
// /favicon.ico would fall through to the SPA rewrite in production.
const here = dirname(fileURLToPath(import.meta.url));
for (const name of [
  "robots.txt",
  "sitemap.xml",
  "og-image.jpg",
  "favicon.ico",
  "favicon.svg",
  "favicon-16x16.png",
  "favicon-32x32.png",
  "favicon-48x48.png",
  "apple-touch-icon.png",
  "icon-192.png",
  "icon-512.png",
  "site.webmanifest",
]) {
  const src = join(here, "..", "public", name);
  if (existsSync(src)) copyFileSync(src, join(here, "dist", name));
}

// The service worker ships ONLY with the public deployment build
// (vercel.json sets KYVA_PUBLIC_DEPLOY=1): the Muse artifact pipeline
// bundles the client into a single JS file and cannot carry a second
// .js in dist, and inside the Muse shell a service worker could not
// control the app anyway. On the public site /sw.js is a real file at
// the root, so Vercel serves it directly (ahead of the SPA rewrite)
// and KYVA becomes installable with Web Push there — which is where
// people actually install it on their phones.
if (process.env.KYVA_PUBLIC_DEPLOY === "1") {
  const src = join(here, "..", "public", "sw.js");
  if (existsSync(src)) copyFileSync(src, join(here, "dist", "sw.js"));
}
