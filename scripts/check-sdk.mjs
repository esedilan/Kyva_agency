// KYVA AGENCY — build-time vendored-SDK guard.
//
// The production incident of 2026-12-07 (found in the Vercel runtime
// logs at 23:05 CST): every POST /api/actions died at import time with
//
//   Error [ERR_MODULE_NOT_FOUND]: Cannot find module
//   '/var/task/node_modules/@hatch/space-sdk/dist/server-contract'
//   imported from '/var/task/node_modules/@hatch/space-sdk/dist/index.js'
//
// Root cause: the vendored @hatch/space-sdk 0.20.1 dist writes its
// relative imports WITHOUT the ".js" extension ("./server-contract").
// Bun (the Muse runtime and the local build) resolves those happily,
// so typecheck and build stayed green — but Vercel functions run on
// Node, whose ESM loader never guesses extensions, so the function
// died before a single migration or seed line could run and the
// marketplace rendered empty over a full database.
//
// The vendored dist now carries explicit ".js" specifiers (patched in
// vendor/space-sdk/dist, .js and .d.ts). This check makes the failure
// impossible to ship again:
//
//   1. Every "exports" / "main" / "types" target in the vendored
//      package.json must exist on disk.
//   2. Every relative import/export specifier in every dist .js file
//      must carry an explicit extension AND resolve to a real file —
//      an extensionless specifier or a missing target (the exact
//      server-contract failure) fails the build.
//   3. When a `node` binary is available, the SDK server entry
//      (dist/index.js) is actually imported under Node — the exact
//      operation that crashed production — and any failure fails
//      the build.
//
// It runs FIRST in `bun run build`, before check:migrations: a bundle
// that cannot even be imported must never reach the later stages.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const sdkDir = join(root, "vendor", "space-sdk");
const distDir = join(sdkDir, "dist");

function fail(lines) {
  console.error("");
  console.error("================================================================");
  console.error("  KYVA BUILD FAILED — vendored @hatch/space-sdk is not loadable");
  console.error("================================================================");
  for (const line of lines) console.error(`  ${line}`);
  console.error("");
  console.error("  The Vercel functions run on Node, whose ESM loader requires");
  console.error("  explicit file extensions and real files for every relative");
  console.error("  import in vendor/space-sdk/dist. An extensionless specifier");
  console.error("  or a missing module kills /api/actions at import time —");
  console.error("  before migrations or seeding — and empties the marketplace.");
  console.error("  That is exactly what happened in production on 2026-12-07");
  console.error("  (ERR_MODULE_NOT_FOUND: dist/server-contract).");
  console.error("");
  console.error("  Fix: restore the complete SDK dist, with explicit \".js\"");
  console.error("  extensions on its relative imports, and build again.");
  console.error("================================================================");
  console.error("");
  process.exit(1);
}

if (!existsSync(distDir)) {
  fail(["vendor/space-sdk/dist does not exist — the vendored SDK is missing."]);
}

// ---- 1. package.json entry points must exist ----
const pkg = JSON.parse(readFileSync(join(sdkDir, "package.json"), "utf8"));
const problems = [];
const entryTargets = new Set();
if (typeof pkg.main === "string") entryTargets.add(pkg.main);
if (typeof pkg.types === "string") entryTargets.add(pkg.types);
for (const value of Object.values(pkg.exports ?? {})) {
  const targets = typeof value === "string" ? [value] : Object.values(value ?? {});
  for (const t of targets) if (typeof t === "string") entryTargets.add(t);
}
for (const target of entryTargets) {
  if (!existsSync(resolve(sdkDir, target))) {
    problems.push(`package.json points at ${target}, which does not exist`);
  }
}

// ---- 2. every relative specifier: explicit extension + real file ----
// Strip comments first (respecting string literals) so commented-out
// example imports in the generated files are not mistaken for code.
function stripComments(src) {
  let out = "";
  let i = 0;
  let state = "code"; // code | line | block | sq | dq | tpl
  while (i < src.length) {
    const c = src[i];
    const next = src[i + 1] ?? "";
    if (state === "code") {
      if (c === "/" && next === "/") { state = "line"; i += 2; continue; }
      if (c === "/" && next === "*") { state = "block"; i += 2; continue; }
      if (c === "'") state = "sq";
      else if (c === '"') state = "dq";
      else if (c === "`") state = "tpl";
      out += c; i++; continue;
    }
    if (state === "line") {
      if (c === "\n") { state = "code"; out += c; }
      i++; continue;
    }
    if (state === "block") {
      if (c === "*" && next === "/") { state = "code"; i += 2; continue; }
      i++; continue;
    }
    // inside a string literal: copy verbatim, honoring escapes
    out += c;
    if (c === "\\") { out += next; i += 2; continue; }
    if ((state === "sq" && c === "'") || (state === "dq" && c === '"') || (state === "tpl" && c === "`")) {
      state = "code";
    }
    i++;
  }
  return out;
}

function* walkJs(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) yield* walkJs(p);
    else if (entry.name.endsWith(".js")) yield p;
  }
}

const specRe = /(?:from|import)\s*\(?\s*["'](\.\.?\/[^"']+)["']/g;
let specCount = 0;
for (const file of walkJs(distDir)) {
  const src = stripComments(readFileSync(file, "utf8"));
  for (const match of src.matchAll(specRe)) {
    const spec = match[1];
    specCount++;
    const rel = file.slice(root.length + 1);
    if (!/\.[a-z0-9]+$/i.test(spec)) {
      problems.push(
        `${rel}: extensionless specifier "${spec}" — Node ESM cannot resolve it (add the ".js" extension)`,
      );
      continue;
    }
    if (!existsSync(resolve(dirname(file), spec))) {
      problems.push(`${rel}: imports "${spec}", which does not exist in the vendored SDK`);
    }
  }
}

if (problems.length > 0) {
  fail([`${problems.length} problem(s) in vendor/space-sdk:`, "", ...problems]);
}

// ---- 3. prove the server entry actually loads under Node ----
const serverEntry = join(distDir, "index.js");
try {
  execFileSync(
    "node",
    [
      "--input-type=module",
      "-e",
      `const m = await import(${JSON.stringify(pathToFileURL(serverEntry).href)});` +
        `if (typeof m.defineAction !== "function") { console.error("defineAction missing"); process.exit(2); }`,
    ],
    { cwd: root, stdio: ["ignore", "pipe", "pipe"] },
  );
  console.log(
    `check-sdk: OK — vendored @hatch/space-sdk ${pkg.version} is complete ` +
      `(${entryTargets.size} entry points, ${specCount} relative imports verified) ` +
      `and dist/index.js loads under Node.`,
  );
} catch (err) {
  const stderr = err && err.stderr ? String(err.stderr).trim() : "";
  if (err && err.code === "ENOENT") {
    // No node binary in this build environment: the static checks
    // above (extension + existence for every specifier) already cover
    // the incident class deterministically; say so loudly and pass.
    console.log(
      `check-sdk: OK (static) — vendored @hatch/space-sdk ${pkg.version} is complete ` +
        `(${entryTargets.size} entry points, ${specCount} relative imports verified). ` +
        `No node binary available for the live import test.`,
    );
  } else {
    fail([
      "dist/index.js does not load under Node — the production failure mode:",
      "",
      ...(stderr ? stderr.split("\n").slice(0, 6) : [String(err)]),
    ]);
  }
}
