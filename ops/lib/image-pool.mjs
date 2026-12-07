// I/O side of the base-image pool's housekeeping (IMG-R16–R18): what is in the pool, which images VM disks use,
// removing what the plan says, and a failed build's cleanup. Runs as the user, like build-base-image.
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { join } from "node:path";
import { SECURE_PATH } from "./host.mjs";
import { LIBVIRT_URI } from "./libvirt.mjs";
import { parseBackingStores, parseDomainDisks } from "./prune-images-plan.mjs";

const BUILD_DOMAIN = /^nbs-build-(\d{8}T\d{4}Z)$/;

const toolText = (command, args) =>
  execFileSync(command, args, { encoding: "utf8", env: { PATH: SECURE_PATH, LANG: "C.UTF-8" }, stdio: ["ignore", "pipe", "pipe"] });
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
  chainsOf(entries.filter((entry) => entry.name.endsWith(".qcow2") && !entry.name.startsWith("nbs-base-")).map((entry) => join(poolPath, entry.name)));

const domainFacts = () => {
  const names = virshText("list", "--all", "--name").split("\n").map((line) => line.trim()).filter(Boolean);
  const disks = names.flatMap((name) => parseDomainDisks(virshText("domblklist", name, "--details")).map((disk) => ({ name, disk })));
  const chains = disks.map(({ name, disk }) => {
    const chain = backingChain(disk);
    if (!chain.error) return { disk, images: chain.images };
    const fromLibvirt = parseBackingStores(virshText("dumpxml", name));
    return fromLibvirt.length ? { disk, images: fromLibvirt.map(resolved) } : { disk, error: chain.error };
  });
  return {
    runningBuilds: names.map((name) => name.match(BUILD_DOMAIN)?.[1]).filter(Boolean),
    backing: chains.flatMap(({ disk, images }) => (images ?? []).map((image) => ({ image, by: disk }))),
    unreadable: chains.filter((chain) => chain.error).map(({ disk, error }) => ({ disk, error })),
  };
};

/** What planPrune needs from the pool's folder alone (real paths; no libvirt): entries and the backing chains of its disks. */
export const observePoolFolder = (pool, poolPath) => {
  const realPool = resolved(poolPath);
  const entries = poolEntries(realPool);
  return { pool, poolPath: realPool, entries, ...backingOfPoolDisks(realPool, entries) };
};

/** observePoolFolder, plus every libvirt domain's disks and the builds in progress (IMG-R17). */
export const observePrune = (pool, poolPath) => {
  const folder = observePoolFolder(pool, poolPath);
  try {
    const domains = domainFacts();
    return { ...folder, runningBuilds: domains.runningBuilds, backing: [...folder.backing, ...domains.backing], unreadable: [...folder.unreadable, ...domains.unreadable] };
  } catch (error) {
    return { ...folder, runningBuilds: [], unreadable: [...folder.unreadable, { disk: "libvirt's list of VMs", error: firstLine(error) }] };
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

const destroyBuildVm = (name) => {
  try {
    virshText("destroy", name); // transient: destroying it removes it
  } catch {
    // not running: nothing to stop
  }
};

const SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"];

/** Runs the build; on failure or on a signal, cleans up first (IMG-R18). Returns work's result. */
export const runWithCleanup = async (work, cleanup) => {
  const clean = () => {
    if (cleanup.buildVm) destroyBuildVm(cleanup.buildVm);
    removeBuildFiles(cleanup);
  };
  const onSignal = (signal) => {
    console.error(`\n${signal}: stopping the build and removing its files`);
    clean();
    process.exit(128 + ({ SIGHUP: 1, SIGINT: 2, SIGTERM: 15 }[signal]));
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
