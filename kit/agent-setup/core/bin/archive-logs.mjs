#!/usr/bin/env node
// archive-logs — incremental, checksummed, read-only archives of the personal logs.
//
// Archives every file changed since the previous archive from:
//   ~/.agent-workflow/logs/  agent-log, session logs, commit detail files, review ledgers, raw test outputs
//   the coding tools' own transcripts, when present: ~/.claude/projects (Claude Code), ~/.codex/sessions (Codex),
//   ~/.vibe/logs (Mistral Vibe). Add more with AGENT_ARCHIVE_EXTRA (paths separated by the OS path separator).
// into ${AGENT_ARCHIVE_DIR:-~/.agent-workflow/archive}/<UTC date-time>_<host>.tar.gz
// with a manifest <same name>.manifest.json (SHA-256 and size of every file, and of the archive).
// Sources are never modified or deleted. Restore: extract the archives in chronological order.
//
// Usage:
//   node archive-logs.mjs           create an archive of what changed since the last one
//   node archive-logs.mjs --check   print a reminder if the last archive is older than 30 days (for a SessionStart hook)
import { chmodSync, createReadStream, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync, unlinkSync } from "node:fs";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { homedir, hostname, tmpdir } from "node:os";
import { delimiter, join, relative } from "node:path";

const home = homedir();
const archiveDir = process.env.AGENT_ARCHIVE_DIR ?? join(home, ".agent-workflow", "archive");
const stateFile = join(archiveDir, "last-archive.json");
const extra = (process.env.AGENT_ARCHIVE_EXTRA ?? "").split(delimiter).filter(Boolean);
const sources = [
  join(home, ".agent-workflow", "logs"),
  join(home, ".claude", "projects"),
  join(home, ".codex", "sessions"),
  join(home, ".vibe", "logs"),
  ...extra,
];
const REMIND_AFTER_DAYS = 30;

const readState = () => {
  try { return JSON.parse(readFileSync(stateFile, "utf8")); } catch { return null; }
};

if (process.argv.includes("--check")) {
  const state = readState();
  const days = state ? Math.floor((Date.now() - Date.parse(state.time)) / 86_400_000) : null;
  if (days === null || days > REMIND_AFTER_DAYS) {
    console.log(`Personal log archive ${days === null ? "has never been made" : `is ${days} days old`}. ` +
      `Tell the user once: run \`node "$HOME/.agent-workflow/bin/archive-logs.mjs"\`.`);
  }
  process.exit(0);
}

const walk = (dir) => {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isSymbolicLink()) return [];
    return entry.isDirectory() ? walk(path) : [path];
  });
};

const sha256 = (path) => new Promise((resolve, reject) => {
  const hash = createHash("sha256");
  createReadStream(path).on("data", (d) => hash.update(d)).on("end", () => resolve(hash.digest("hex"))).on("error", reject);
});

const state = readState();
const since = state ? Date.parse(state.time) : 0;
const startedAt = new Date();
const files = sources.flatMap(walk).filter((path) => statSync(path).mtimeMs > since);

if (files.length === 0) {
  console.log("Nothing changed since the last archive.");
  process.exit(0);
}

mkdirSync(archiveDir, { recursive: true });
const pad = (n) => String(n).padStart(2, "0");
const stamp = `${startedAt.getUTCFullYear()}-${pad(startedAt.getUTCMonth() + 1)}-${pad(startedAt.getUTCDate())}` +
  `-${pad(startedAt.getUTCHours())}${pad(startedAt.getUTCMinutes())}${pad(startedAt.getUTCSeconds())}Z`;
const host = hostname().toLowerCase().replace(/[^a-z0-9-]+/g, "-");
// Never reuse a name: an existing archive is never overwritten.
let name = `${stamp}_${host}`;
for (let n = 2; existsSync(join(archiveDir, `${name}.tar.gz`)); n++) name = `${stamp}_${host}-${n}`;
const base = join(archiveDir, name);
const archivePath = `${base}.tar.gz`;
const manifestPath = `${base}.manifest.json`;

// tar ships with Linux, macOS and Windows 10+; paths are stored relative to the home folder.
const relPaths = files.map((path) => relative(home, path).split("\\").join("/"));
const listFile = join(tmpdir(), `archive-logs-${process.pid}.txt`);
writeFileSync(listFile, relPaths.join("\n") + "\n");
try {
  execFileSync("tar", ["-czf", archivePath, "-C", home, "-T", listFile], { stdio: ["ignore", "ignore", "inherit"] });
} finally {
  unlinkSync(listFile);
}

const entries = [];
for (const [index, path] of files.entries()) {
  const info = statSync(path);
  entries.push({ path: relPaths[index], size: info.size, modified: info.mtime.toISOString(), sha256: await sha256(path) });
}
const manifest = {
  created: startedAt.toISOString(),
  host: hostname(),
  since: state?.time ?? null,
  archive: { file: `${name}.tar.gz`, size: statSync(archivePath).size, sha256: await sha256(archivePath) },
  files: entries,
};
writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
for (const path of [archivePath, manifestPath]) {
  try { chmodSync(path, 0o444); } catch {}
}
writeFileSync(stateFile, JSON.stringify({ time: startedAt.toISOString(), archive: manifest.archive.file }, null, 2) + "\n");

console.log(`Archived ${files.length} files → ${archivePath}`);
console.log(`Manifest → ${manifestPath}`);
console.log("Copy both to your backup location (or set AGENT_ARCHIVE_DIR to a synced folder).");
