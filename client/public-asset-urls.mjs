// KYVA AGENCY — deep-link fix for the PUBLIC deployment (Vercel).
//
// Root cause (2026-12-10): Bun emits every client asset URL RELATIVE to
// the document — `./assets/index-<hash>.js`, `./assets/index-<hash>.css`,
// `./assets/favicon-*.png`, and inside the JS bundle the category images
// (`"./assets/cat-*.webp"`) plus the service-worker registration
// (`register("sw.js")`). That is correct inside the Muse artifact shell,
// where the app lives under `/spaces/v2/<slug>/` and the document base is
// that folder.
//
// On Vercel the same `index.html` is served from the site ROOT through the
// SPA rewrite (`vercel.json`: `{"destination": "/index.html",
// "source": "/(.*)"}`). A direct load of a bare single-segment path such
// as `/explorar` happens to work — URL resolution treats `/explorar` as a
// file, so `./assets/...` still resolves against `/`. But ANY path with a
// trailing slash or a second segment (`/explorar/`, `/contests/abc`, a
// shared link of that shape) makes `./assets/...` resolve UNDER the path
// (`/explorar/assets/index-<hash>.js`), the rewrite answers that request
// with `index.html` (HTTP 200, `text/html`), and the browser refuses the
// module script ("Expected a JavaScript-or-Wasm module script but the
// server responded with a MIME type of text/html") — the app never boots
// and the page stays blank. Same for the CSS, the category images and the
// service worker (the latter fails silently, caught in `pwa.ts`).
//
// Fix (public deployment ONLY — the artifact build keeps its relative
// URLs): after the bundle is emitted, rewrite every emitted local asset
// reference to a ROOT-ABSOLUTE URL (`/assets/...`, `/favicon.ico`,
// `/sw.js`), plus the SDK action endpoint (`"./actions"` -> `"/actions"`,
// resolved against `location.href` by `createActionClient` — without it a
// deep-loaded app would boot but every data call would POST under the deep
// path and get HTML back). Root-absolute URLs resolve from `/` no matter
//
// This module is the single source of truth for that rewrite. It is used
// by `client/build.mjs` (the real build, where `vercel.json` sets
// `KYVA_PUBLIC_DEPLOY=1`) and by `verify-build-local.mjs` (the
// verification-only local replica), so the locally verified bundle is the
// bundle Vercel ships.

import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// Files that live at the bundle root (copied there from `public/` by
// `client/build.mjs`) and are linked from `index.html` with a bare
// relative href, e.g. `href="favicon.ico"`.
const ROOT_FILES = [
  "favicon.ico",
  "favicon.svg",
  "favicon-16x16.png",
  "favicon-32x32.png",
  "favicon-48x48.png",
  "apple-touch-icon.png",
  "site.webmanifest",
];

const ROOT_FILES_RE = new RegExp(
  `(["'])(${ROOT_FILES.map((n) => n.replace(/\./g, "\\.")).join("|")})\\1`,
  "g",
);

function rewriteText(text) {
  let count = 0;
  // ./assets/<file> -> /assets/<file> (double-quoted, single-quoted and
  // template-literal forms; covers index.html, the JS bundle and CSS).
  // Deliberately NOT touching `new URL(".", ...)` / `new URL("..", ...)`
  // — those resolve against the module URL, not the document, and are
  // already correct.
  for (const [from, to] of [
    ['"./assets/', '"/assets/'],
    ["'./assets/", "'/assets/"],
    ["`./assets/", "`/assets/"],
  ]) {
    const n = text.split(from).length - 1;
    if (n > 0) {
      text = text.split(from).join(to);
      count += n;
    }
  }
  // Bare root-file refs in index.html: href="favicon.ico" -> "/favicon.ico".
  text = text.replace(ROOT_FILES_RE, (_m, q, name) => {
    count += 1;
    return `${q}/${name}${q}`;
  });
  // Service-worker registration (the only "sw.js" string in the bundle):
  // register("sw.js") -> register("/sw.js"), so the worker is fetched
  // from the root on deep loads instead of from under the deep path.
  // The registration is still caught in `pwa.ts`, so a missing worker
  // stays non-fatal.
  const sw = text.split('"sw.js"').length - 1;
  if (sw > 0) {
    text = text.split('"sw.js"').join('"/sw.js"');
    count += sw;
  }
  // Action endpoint (the only "./actions" string in the bundle): the SDK
  // client (`createActionClient`, DEFAULT_ENDPOINT = "./actions") resolves
  // it against `location.href`, so on a deep load every data call would
  // POST to `/explorar/actions` (or `/contests/actions`) and the SPA
  // rewrite would answer with HTML — the app would boot but every
  // request would fail and the marketplace would render empty. "/actions"
  // is what `vercel.json` already rewrites to `/api/actions`, and it
  // resolves from the root on every path.
  const actions = text.split('"./actions"').length - 1;
  if (actions > 0) {
    text = text.split('"./actions"').join('"/actions"');
    count += actions;
  }
  return { text, count };
}

// Rewrites `dist/index.html` and every `.js` / `.css` file under
// `dist/assets/` in place. Returns a per-file report of replacements
// made (empty when nothing matched, e.g. a non-public build).
export function makePublicAssetUrlsAbsolute(distDir) {
  const report = [];
  const htmlPath = join(distDir, "index.html");
  const html = readFileSync(htmlPath, "utf8");
  const rewrittenHtml = rewriteText(html);
  if (rewrittenHtml.count > 0) {
    writeFileSync(htmlPath, rewrittenHtml.text);
    report.push({ file: "index.html", replacements: rewrittenHtml.count });
  }
  const assetsDir = join(distDir, "assets");
  let names = [];
  try {
    names = readdirSync(assetsDir);
  } catch {
    names = [];
  }
  for (const name of names) {
    if (!/\.(js|css)$/.test(name)) continue;
    const path = join(assetsDir, name);
    const rewritten = rewriteText(readFileSync(path, "utf8"));
    if (rewritten.count > 0) {
      writeFileSync(path, rewritten.text);
      report.push({ file: `assets/${name}`, replacements: rewritten.count });
    }
  }
  return report;
}
