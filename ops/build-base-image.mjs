#!/usr/bin/env node
// Builds a new base image for the project VMs (spec docs/specs/IMG-base-image.md).
// Runs as you, through libvirt (group libvirt): no sudo. Each run adds a new read-only image.
//
// Usage: node ops/build-base-image.mjs [--host <name>] [--dry-run]
import { execFileSync } from "node:child_process";
import { accessSync, constants, existsSync, readdirSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { REQUIRED_TOOLS, buildFreeBytes, parsePoolActive, parsePoolPath, planBaseImage, stampOf } from "./lib/base-image-plan.mjs";
import { VM_LAYER } from "./lib/base-image-content.mjs";
import { SANDBOX_PROOF_SOURCE } from "./lib/general-review-image.ts";
import { formatConfigErrors, hostNameFrom, loadConfig } from "./lib/config.mjs";
import { SECURE_PATH, applyPlan, findCommand } from "./lib/host.mjs";
import { baseImageName, buildVmName, ubuntuArch, ubuntuImageFile } from "./lib/layout.mjs";
import { applyPoolAction, claimingStamp, lockPool, observePrune, runWithCleanup } from "./lib/image-pool.mjs";
import { applyImageAction, freeBytesOf, virsh } from "./lib/libvirt.mjs";
import { formatPlan } from "./lib/plan.mjs";

const FAILURE_HINT = "Nothing was published. What this run made is removed as said above (IMG-R18); if its VM started, its console log stays in the pool (readable with sudo). A new run starts a new build.";
const USAGE = "Usage: node ops/build-base-image.mjs [--host <name>] [--dry-run]";
const repoDir = fileURLToPath(new URL("..", import.meta.url));

const parseCommandLine = (args) => {
  try {
    const { values } = parseArgs({ args, options: { host: { type: "string" }, "dry-run": { type: "boolean" }, help: { type: "boolean", short: "h" } } });
    return { ok: true, host: values.host, dryRun: Boolean(values["dry-run"]), help: Boolean(values.help) };
  } catch (error) {
    return { ok: false, error: error.message };
  }
};

const isWritable = (path) => {
  try {
    accessSync(path, constants.W_OK);
    return true;
  } catch {
    return false;
  }
};

const observePool = (pool) => {
  try {
    const path = parsePoolPath(virsh("pool-dumpxml", pool));
    if (!path) return { error: "has no folder (only directory pools are supported)" };
    return { path, active: parsePoolActive(virsh("pool-info", pool)), writable: isWritable(path) };
  } catch (error) {
    return { error: error.message.split("\n").find((line) => line.startsWith("error:")) ?? "virsh failed" };
  }
};

const git = (...args) => execFileSync("git", ["-C", repoDir, ...args], { encoding: "utf8", env: { PATH: SECURE_PATH } });
const gitBytes = (dir, ...args) => execFileSync("git", ["-C", dir, ...args], { env: { PATH: SECURE_PATH }, stdio: ["ignore", "pipe", "pipe"] });
const firstErrorLine = (error) => (error.stderr?.toString() || error.message).split("\n")[0];

const observeRepo = () => {
  try {
    return { repo: { commit: git("rev-parse", "HEAD").trim(), dirty: git("status", "--porcelain", "--", "config", "ops", "skills", "kit/agent-setup") /* skills: the VM layer's source (IMG-R14); the kit (AGC-R7) */.trim() !== "" } };
  } catch (error) {
    return { repo: { error: error.message.split("\n")[0] } };
  }
};

// AGC-R7: the kit tree at the manifest's commit (git archive: never local changes), and its digest for the manifest.
const observeKit = (commit) => {
  try {
    return {
      kit: {
        tree: git("rev-parse", `${commit}:kit/agent-setup`).trim(),
        dirty: git("status", "--porcelain", "--", "kit/agent-setup").trim() !== "",
        archiveBase64: gitBytes(repoDir, "archive", "--format=tar.gz", `${commit}:kit/agent-setup`).toString("base64"),
      },
    };
  } catch (error) {
    return { kit: { error: firstErrorLine(error) } };
  }
};

// IMG-R14: a file of the repo at the manifest's commit (like the kit: never local changes).
const observeRepoFile = (commit) => (file) => {
  try {
    return { ...file, base64: gitBytes(repoDir, "show", `${commit}:${file.source}`).toString("base64") };
  } catch (error) {
    return { source: file.source, error: firstErrorLine(error) };
  }
};

// IMG-R16: the keep rule's facts are read only when the pool is short of room.
const observeSpace = (config, pool, poolPath) => {
  try {
    const freeBytes = freeBytesOf(poolPath);
    return freeBytes >= buildFreeBytes(config) ? { freeBytes } : { freeBytes, prune: observePrune(pool, poolPath) };
  } catch (error) {
    return { error: error.message.split("\n")[0] };
  }
};

const POOL_ACTIONS = new Set(["removeImageFiles", "refreshPool"]);
const applyBuildAction = (action) => (POOL_ACTIONS.has(action.type) ? applyPoolAction(action) : applyImageAction(action));

/** Pool files and the build VM already named with this stamp: another build of the same minute (IMG-R18). */
const stampTaken = (poolPath, stamp) => {
  try {
    const files = readdirSync(poolPath).filter((name) => name.startsWith(`${baseImageName(stamp)}.`));
    const domains = virsh("list", "--all", "--name").split("\n").map((line) => line.trim());
    return [...files, ...(domains.includes(buildVmName(stamp)) ? [buildVmName(stamp)] : [])];
  } catch (error) {
    return { error: firstErrorLine(error) };
  }
};

const observe = (config, stamp) => {
  const pool = observePool(config.libvirtPool);
  const repo = observeRepo();
  const arch = ubuntuArch(process.arch);
  const upstream = pool.path && arch ? `${pool.path}/${ubuntuImageFile(config.baseImage.ubuntuRelease, config.baseImage.ubuntuBuild, arch)}` : null;
  return {
    platform: process.platform,
    arch: process.arch,
    commands: Object.fromEntries(REQUIRED_TOOLS.map((name) => [name, findCommand(name)])),
    pool,
    space: pool.path ? observeSpace(config, config.libvirtPool, pool.path) : {},
    stampTaken: pool.path ? stampTaken(pool.path, stamp) : [],
    upstreamExists: upstream ? existsSync(upstream) : false,
    ...repo,
    ...(repo.repo.commit ? observeKit(repo.repo.commit) : { kit: { error: "no repo commit" } }),
    vmLayer: repo.repo.commit ? VM_LAYER.map(observeRepoFile(repo.repo.commit)) : [],
    ...(config.generalReview && repo.repo.commit ? { generalReviewProof: observeRepoFile(repo.repo.commit)({ source: SANDBOX_PROOF_SOURCE }) } : {}),
  };
};

const main = async () => {
  const commandLine = parseCommandLine(process.argv.slice(2));
  if (!commandLine.ok || commandLine.help) {
    console.error(commandLine.ok ? USAGE : `${commandLine.error}\n${USAGE}`);
    return commandLine.ok ? 0 : 2;
  }
  const hostName = hostNameFrom(commandLine.host, hostname());
  const loaded = loadConfig(fileURLToPath(new URL("../config/", import.meta.url)), hostName);
  if (!loaded.ok) {
    console.error(`Configuration error:\n${formatConfigErrors(loaded.errors)}`);
    return 1;
  }
  // PRN-R3, PRN-D4: a real build holds the pool's lock from before it observes until it ends; a dry run doesn't.
  const lock = commandLine.dryRun ? { ok: true } : lockPool(loaded.config.libvirtPool, "build-base-image");
  if (!lock.ok) {
    console.error(lock.message);
    return 1;
  }
  const stamp = stampOf(new Date());
  const plan = planBaseImage(loaded.config, observe(loaded.config, stamp), stamp);
  console.log(formatPlan(`build-base-image: host ${hostName}${commandLine.dryRun ? " (dry run: nothing is changed)" : ""}`, plan));
  if (plan.stops.length) return 1;
  if (commandLine.dryRun) return 0;
  console.log("");
  // IMG-R18: whatever stops the build (a failed step, a signal), its files go before the script exits.
  // IMG-R18 (review F3): the run cleans up only once it owns its stamp (its seed folder made).
  const claim = claimingStamp(applyBuildAction);
  return (await runWithCleanup(() => applyPlan(plan.actions, claim.apply, FAILURE_HINT), plan.cleanup, claim.owned)) ? 0 : 1;
};

process.exitCode = await main();
