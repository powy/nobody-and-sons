// I/O side of the base-image pool's housekeeping (IMG-R16–R18): what is in the pool, which images VM disks use,
// removing what the plan says, and a failed build's cleanup. Runs as the user, like build-base-image.
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { constants } from "node:os";
import { join } from "node:path";
import { SECURE_PATH } from "./host.mjs";
import { BUILD_VM_NAME, isBaseImageFile } from "./layout.mjs";
import { parsePoolPath } from "./base-image-plan.mjs";
import { LIBVIRT_URI } from "./libvirt.mjs";
import { heldMessage, releasePoolLock, stuckMessage, takePoolLock } from "./pool-lock.mjs";
import { parseBackingStores, parseDomainDisks } from "./prune-images-plan.mjs";
import { isVmFileName } from "./prune-removed-plan.mjs";

const BUILD_DOMAIN = BUILD_VM_NAME;

// PRN-S3 review: a stuck libvirt or qemu-img fails its call after TOOL_TIMEOUT_MS instead of holding the whole run (and
// the pool's lock): the target that called it stops, the others go on (PRN-D1).
const TOOL_TIMEOUT_MS = 120_000;
const toolText = (command, args) =>
  execFileSync(command, args, { encoding: "utf8", env: { PATH: SECURE_PATH, LANG: "C.UTF-8" }, stdio: ["ignore", "pipe", "pipe"], timeout: TOOL_TIMEOUT_MS });
const virshText = (...args) => toolText("virsh", ["--connect", LIBVIRT_URI, ...args]);
const firstLine = (error) => (error.stderr?.toString().trim() || error.message).split("\n")[0];

/** Space a file or folder takes on disk (allocated blocks: qcow2 files are sparse). */
const diskBytes = (path) => {
  const stat = lstatSync(path);
  if (!stat.isDirectory()) return stat.blocks * 512;
  return readdirSync(path).reduce((total, name) => total + diskBytes(join(path, name)), stat.blocks * 512);
};

/** The pool folder's entries with the space each takes on disk (a folder: its files). */
export const poolEntries = (poolPath) => readdirSync(poolPath).sort().map((name) => ({ name, bytes: diskBytes(join(poolPath, name)) }));

const resolved = (path) => {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
};

/** The images under one disk, whole chain, as real paths; or the reason they cannot be read. */
const backingChain = (disk) => {
  try {
    // -U: reads the header without taking the lock a running VM holds.
    const chain = JSON.parse(toolText("qemu-img", ["info", "-U", "--backing-chain", "--output=json", disk]));
    return { images: chain.slice(1).map((entry) => resolved(entry.filename)) };
  } catch (error) {
    return { error: firstLine(error) };
  }
};

const chainsOf = (disks) => {
  const results = disks.map((disk) => ({ disk, ...backingChain(disk) }));
  return {
    backing: results.flatMap(({ disk, images }) => (images ?? []).map((image) => ({ image, by: disk }))),
    unreadable: results.filter((result) => result.error).map(({ disk, error }) => ({ disk, error })),
  };
};

/** The base images that the pool's other qcow2 disks use as backing files (whole chains). */
export const backingOfPoolDisks = (poolPath, entries) =>
  chainsOf(entries.filter((entry) => entry.name.endsWith(".qcow2") && !isBaseImageFile(entry.name)).map((entry) => join(poolPath, entry.name)));

const domainFacts = () => {
  const names = virshText("list", "--all", "--name").split("\n").map((line) => line.trim()).filter(Boolean);
  const listed = names.map((name) => ({ name, ...parseDomainDisks(virshText("domblklist", name, "--details")) }));
  const disks = listed.flatMap(({ name, files }) => files.map((disk) => ({ name, disk })));
  const others = listed.flatMap(({ name, others: rows }) => rows.map((row) => ({ disk: `${name}'s ${row.target} (${row.source})`, error: `a ${row.type} disk: its backing chain is not read` })));
  const chains = disks.map(({ name, disk }) => {
    const chain = backingChain(disk);
    if (!chain.error) return { disk, images: chain.images };
    const fromLibvirt = parseBackingStores(virshText("dumpxml", name));
    return fromLibvirt.length ? { disk, images: fromLibvirt.map(resolved) } : { disk, error: chain.error };
  });
  return {
    runningBuilds: names.map((name) => name.match(BUILD_DOMAIN)?.[1]).filter(Boolean),
    backing: chains.flatMap(({ disk, images }) => (images ?? []).map((image) => ({ image, by: disk }))),
    unreadable: [...chains.filter((chain) => chain.error).map(({ disk, error }) => ({ disk, error })), ...others],
  };
};

/** What planPrune needs from the pool's folder alone (real paths; no libvirt): entries and the backing chains of its disks. */
export const observePoolFolder = (pool, poolPath) => {
  const realPool = resolved(poolPath);
  const entries = poolEntries(realPool);
  return { pool, poolPath: realPool, entries, ...backingOfPoolDisks(realPool, entries) };
};

/** An entry's size on disk and last change, or null when it went away meanwhile (a build cleaning up: PRN-S3 review). */
const entryFacts = (folder, name) => {
  try {
    return { name, bytes: diskBytes(join(folder, name)), mtimeMs: lstatSync(join(folder, name)).mtimeMs };
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
};

/**
 * PRN-R6: the pool folder's entries (real path) whose name `wanted` accepts, each with its size on disk and its last
 * change (a folder: its own); an entry gone meanwhile is left out.
 */
export const observePoolFiles = (poolPath, wanted = () => true) => {
  const realPool = resolved(poolPath);
  const entries = readdirSync(realPool)
    .filter(wanted)
    .sort()
    .map((name) => entryFacts(realPool, name))
    .filter(Boolean);
  return { poolPath: realPool, entries };
};

const domainNames = () => virshText("list", "--all", "--name").split("\n").map((line) => line.trim()).filter(Boolean);

/**
 * A domain's disk files; none when the domain went away meanwhile (a build VM is transient: PRN-S3 review). virsh says
 * "failed to get domain" for a lost connection too (domainState), so a domain counts as gone only when a fresh list,
 * which succeeded, no longer names it; otherwise the error stands (the target stops: never a disk in use reported).
 */
const domainDiskFiles = (name) => {
  try {
    return parseDomainDisks(virshText("domblklist", name, "--details")).files.map(resolved);
  } catch (error) {
    if (MISSING_DOMAIN.test(String(error.stderr)) && !domainNames().includes(name)) return [];
    throw error;
  }
};

/**
 * PRN-R6: what the removed-vms target needs: the pool's VM files (only those: an unrelated folder is never walked) with
 * their size and last change (real paths), libvirt's domains and every disk file they use; domainsError when libvirt
 * can't be read.
 */
export const observeRemovedVms = (poolPath) => {
  const { poolPath: realPool, entries } = observePoolFiles(poolPath, isVmFileName);
  try {
    const domains = domainNames();
    const domainDisks = domains.flatMap(domainDiskFiles);
    return { poolPath: realPool, entries, domains, domainDisks };
  } catch (error) {
    return { poolPath: realPool, entries, domainsError: firstLine(error) };
  }
};

/** observePoolFolder, plus every libvirt domain's disks and the builds in progress (IMG-R17). */
export const observePrune = (pool, poolPath) => {
  const folder = observePoolFolder(pool, poolPath);
  try {
    const domains = domainFacts();
    return { ...folder, runningBuilds: domains.runningBuilds, backing: [...folder.backing, ...domains.backing], unreadable: [...folder.unreadable, ...domains.unreadable] };
  } catch (error) {
    return { ...folder, runningBuilds: [], domainsError: firstLine(error) };
  }
};

/** Applies one prune action (removeImageFiles, refreshPool). */
export const applyPoolAction = async (action) => {
  switch (action.type) {
    case "removeImageFiles":
      for (const path of action.paths) rmSync(path, { recursive: true, force: true });
      return;
    case "refreshPool":
      virshText("pool-refresh", action.pool);
      return;
    default:
      throw new Error(`unknown action type: ${action.type}`);
  }
};

/** Removes a failed build's files (IMG-R18); safe to run twice. Its console log stays: the one trace of why. */
export const removeBuildFiles = (cleanup) => {
  for (const path of cleanup.paths) rmSync(path, { recursive: true, force: true });
  if (!existsSync(cleanup.image)) rmSync(cleanup.manifest, { force: true });
};

const MISSING_DOMAIN = /failed to get domain|Domain not found|domain is not running/i;

// IMG-R18: a VM already gone is the usual case; anything else is said, with the command, and never stops the cleanup.
const destroyBuildVm = (name) => {
  try {
    virshText("destroy", name); // transient: destroying it removes it
  } catch (error) {
    if (!MISSING_DOMAIN.test(String(error.stderr))) console.error(`could not stop the build VM ${name} (${firstLine(error)}): stop it by hand with virsh --connect ${LIBVIRT_URI} destroy ${name}`);
  }
};

/**
 * IMG-R18 (review F3): a build owns its stamp once it has made its seed folder (mkdir is atomic). When that mkdir
 * failed (EEXIST: another build of the same minute owns it), this run made nothing and its cleanup removes nothing.
 * A later error of writeSeed (xorriso) comes after the folder was made.
 */
export const ownsStamp = (error, seedDir) => !(error?.syscall === "mkdir" && error?.path === seedDir);

/**
 * Wraps a build's apply function so that the run knows when it owns its stamp: after writeSeed made the seed
 * folder (IMG-R18). Returns the wrapped apply and owned(), for runWithCleanup.
 */
export const claimingStamp = (applyAction) => {
  let owned = false;
  const apply = async (action) => {
    if (action.type !== "writeSeed") return applyAction(action);
    try {
      await applyAction(action);
      owned = true;
    } catch (error) {
      owned = ownsStamp(error, action.dir);
      throw error;
    }
  };
  return { apply, owned: () => owned };
};

const SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"];

/**
 * Runs the build; on failure or on a signal, cleans up first (IMG-R18), if this run owns its stamp. Returns work's
 * result. On a signal it ends the process itself (128 + the signal's number), after the cleanup.
 */
export const runWithCleanup = async (work, cleanup, owned = () => true) => {
  // Never throws: a cleanup error must not hide the build's own failure, nor skip the exit on a signal.
  const clean = () => {
    if (!owned()) return;
    if (cleanup.buildVm) destroyBuildVm(cleanup.buildVm);
    try {
      removeBuildFiles(cleanup);
    } catch (error) {
      console.error(`could not remove every file of the build: ${firstLine(error)}; prune removes the rest`);
    }
  };
  const onSignal = (signal) => {
    console.error(owned() ? `\n${signal}: stopping the build and removing its files` : `\n${signal}: stopping; this run made no build file`);
    clean();
    process.exit(128 + constants.signals[signal]);
  };
  for (const signal of SIGNALS) process.on(signal, onSignal);
  try {
    const ok = await work();
    if (!ok) clean();
    return ok;
  } catch (error) {
    clean();
    throw error;
  } finally {
    for (const signal of SIGNALS) process.off(signal, onSignal);
  }
};

/**
 * PRN-R3: takes the lock of a libvirt pool for `what` (a script's name) until the process exits, whatever ends it
 * (a return, process.exit, an uncaught error); a signal without a handler (prune, create-vm) leaves it, judged stale
 * afterwards since its process is gone. Returns {ok, path} or {ok: false, message}.
 */
export const lockPool = (pool, what) => {
  try {
    const path = parsePoolPath(virshText("pool-dumpxml", pool));
    if (!path) return { ok: false, message: `libvirt pool ${pool} has no folder (only directory pools are supported)` };
    const taken = takePoolLock(path, what, new Date());
    if (!taken.ok) return { ok: false, message: taken.stuck ? stuckMessage(taken.stuck) : heldMessage(path, taken.holder) };
    process.once("exit", () => releasePoolLock(path));
    return { ok: true, path };
  } catch (error) {
    return { ok: false, message: `cannot take the lock of libvirt pool ${pool}: ${firstLine(error)}` };
  }
};
