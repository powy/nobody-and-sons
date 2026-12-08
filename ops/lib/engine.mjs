// The engine copy the hourly service runs (spec docs/specs/HRLY-hourly-service.md, HRLY-D4): which files, its
// digest, its folders. Pure: read by the plan (hourly-units.mjs) and by the copy itself (host.mjs).
import { createHash } from "node:crypto";
import { OPT_BASE } from "./layout.mjs";

const TEST_FILE = /\.(test|integration|testhost)\.(mjs|ts)$/;
/** TS-D9: the root package.json, for its "type": Node reads it above the copy's .ts files. */
export const ENGINE_ROOT_FILES = ["package.json"];

/** What the engine copy holds: the scripts of ops/ (.mjs and .ts) without their tests, config/'s JSON, and the root files of ENGINE_ROOT_FILES. */
export const isEngineFile = (path) =>
  !path.split("/").includes("..") &&
  ((path.startsWith("ops/") && (path.endsWith(".mjs") || path.endsWith(".ts")) && !TEST_FILE.test(path)) ||
    (path.startsWith("config/") && path.endsWith(".json")) ||
    ENGINE_ROOT_FILES.includes(path));

const byPath = (a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);

/** Every file's path and content, length-prefixed, in path order. */
export const engineDigest = (files) => {
  const hash = createHash("sha256");
  for (const { path, content } of [...files].sort(byPath)) {
    for (const part of [path, content]) hash.update(`${Buffer.byteLength(part)}:`).update(part);
  }
  return hash.digest("hex");
};

/** The folder of one engine version. */
export const engineFolder = (digest) => `${OPT_BASE}/engine-${digest.slice(0, 16)}`;

/** The folders a copy of these files needs (relative): every ancestor of every file, once, parents first. */
export const engineFolders = (paths) => {
  const ancestors = paths.flatMap((path) => {
    const parts = path.split("/").slice(0, -1);
    return parts.map((_, index) => parts.slice(0, index + 1).join("/"));
  });
  return [...new Set(ancestors)].sort();
};
