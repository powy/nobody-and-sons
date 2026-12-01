#!/usr/bin/env node
// install.mjs — copies the project kit into a repository, never overwriting existing files.
// Usage: node install.mjs <path-to-repo> [--dry-run]
import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const kitDir = dirname(fileURLToPath(import.meta.url));
const [target, flag] = process.argv.slice(2);
const dryRun = flag === "--dry-run";
if (!target || !existsSync(target) || !statSync(target).isDirectory()) {
  console.error("usage: node install.mjs <path-to-repo> [--dry-run]");
  process.exit(1);
}
const skip = new Set(["install.mjs", "README.md", "SETUP-GUIDE.md"]); // kit-level files, not project files

const walk = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? walk(path) : [path];
  });

const copied = [];
const kept = [];
for (const source of walk(kitDir)) {
  const rel = relative(kitDir, source);
  if (skip.has(rel)) continue;
  const destination = join(resolve(target), rel);
  if (existsSync(destination)) {
    kept.push(rel);
    continue;
  }
  if (!dryRun) {
    mkdirSync(dirname(destination), { recursive: true });
    copyFileSync(source, destination);
  }
  copied.push(rel);
}

console.log(`${dryRun ? "Would copy" : "Copied"} (${copied.length}):`);
copied.forEach((f) => console.log(`  + ${f}`));
if (kept.length) {
  console.log(`Already present, left untouched (${kept.length}) — merge by hand if needed:`);
  kept.forEach((f) => console.log(`  = ${f}`));
}
console.log("\nNext: fill the <placeholders> in AGENTS.md, docs/architecture.md and docs/glossary.md (or run the setup-project skill).");
