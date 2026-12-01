// I/O side of the VM scripts: downloads, disk images, libvirt (docs/architecture.md: thin shell).
// Runs as the user, through qemu:///system (group libvirt); never needs root.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, createWriteStream, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { join } from "node:path";
import { SECURE_PATH } from "./host.mjs";

export const LIBVIRT_URI = "qemu:///system";

const DOWNLOAD_TIMEOUT_MS = 60 * 60 * 1000;
const POLL_INTERVAL_MS = 15 * 1000;

/** Runs a tool with SECURE_PATH and returns its output (stderr goes to the console). */
export const tool = (command, args, { capture = true, quiet = false } = {}) =>
  execFileSync(command, args, {
    encoding: "utf8",
    env: { PATH: SECURE_PATH, LANG: "C.UTF-8", HOME: process.env.HOME },
    stdio: ["ignore", capture ? "pipe" : "inherit", quiet ? "pipe" : "inherit"],
  });

export const virsh = (...args) => tool("virsh", ["--connect", LIBVIRT_URI, ...args]);

const DOWNLOAD_ATTEMPTS = 3;

// fetch() reports "fetch failed" and hides the network error in `cause`.
const fetchOrExplain = async (url) => {
  try {
    return await fetch(url, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
  } catch (error) {
    throw new Error(`download failed: ${url}: ${[error.cause?.code, error.cause?.message ?? error.message].filter(Boolean).join(" ")}`);
  }
};

const downloadOnce = async ({ url, sha256, target }) => {
  const partial = `${target}.part`;
  const response = await fetchOrExplain(url);
  if (!response.ok) throw new Error(`download failed: ${url}: HTTP ${response.status}`);
  const hash = createHash("sha256");
  const hashing = new Transform({
    transform(chunk, _encoding, done) {
      hash.update(chunk);
      done(null, chunk);
    },
  });
  try {
    await pipeline(Readable.fromWeb(response.body), hashing, createWriteStream(partial, { mode: 0o644 }));
    const actual = hash.digest("hex");
    if (actual !== sha256) throw new Error(`checksum mismatch for ${url}: expected ${sha256}, got ${actual}`);
    renameSync(partial, target);
    chmodSync(target, 0o444); // the upstream image is never modified
  } finally {
    rmSync(partial, { force: true }); // this run's own partial download
  }
};

/** Downloads `url` to `target`, streaming, and keeps it only if its SHA-256 matches (IMG-R3). Network errors are retried. */
export const downloadVerified = async (download) => {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await downloadOnce(download);
    } catch (error) {
      if (attempt === DOWNLOAD_ATTEMPTS || error.message.startsWith("checksum mismatch")) throw error;
      console.log(`  ${error.message}; retrying (${attempt + 1}/${DOWNLOAD_ATTEMPTS})`);
      await sleep(attempt * 10 * 1000);
    }
  }
};

const writeSeed = ({ dir, iso, userData, metaData }) => {
  mkdirSync(dir);
  writeFileSync(join(dir, "user-data"), userData, { mode: 0o644 });
  writeFileSync(join(dir, "meta-data"), metaData, { mode: 0o644 });
  // NoCloud seed: an ISO labelled "cidata" holding user-data and meta-data.
  tool("xorriso", ["-as", "mkisofs", "-quiet", "-output", iso, "-volid", "cidata", "-joliet", "-rock", join(dir, "user-data"), join(dir, "meta-data")]);
};

const createOverlay = ({ backing, path, sizeGiB }) => {
  // Ubuntu's .img cloud images are qcow2 files.
  tool("qemu-img", ["create", "-q", "-f", "qcow2", "-F", "qcow2", "-b", backing, path, `${sizeGiB}G`]);
};

const sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

const domainIsRunning = (name) => {
  try {
    return tool("virsh", ["--connect", LIBVIRT_URI, "domstate", name], { quiet: true }).trim() !== "shut off";
  } catch {
    return false; // a transient domain disappears when it powers off
  }
};

const STATUS_DISK_BYTES = 1024 * 1024;

const runBuildVm = async ({ name, overlay, seedIso, statusDisk, statusSerial, consoleLog, osVariant, memoryMiB, vcpus, timeoutMinutes }) => {
  // IMG-D1: the guest writes its result on this disk. The console log is rewritten by libvirt's log
  // daemon as root, mode 600; a disk we created is handed back to us when the VM stops.
  writeFileSync(statusDisk, Buffer.alloc(STATUS_DISK_BYTES), { mode: 0o644 });
  tool(
    "virt-install",
    [
      "--connect", LIBVIRT_URI,
      "--name", name,
      "--transient",
      "--import",
      "--memory", String(memoryMiB),
      "--vcpus", String(vcpus),
      "--os-variant", osVariant,
      "--disk", `path=${overlay},format=qcow2,bus=virtio`,
      "--disk", `path=${seedIso},device=cdrom`,
      "--disk", `path=${statusDisk},format=raw,bus=virtio,serial=${statusSerial}`,
      "--network", "network=default,model=virtio",
      "--graphics", "none",
      "--serial", `file,path=${consoleLog}`,
      "--noautoconsole",
    ],
    { capture: false },
  );
  const deadline = Date.now() + timeoutMinutes * 60 * 1000;
  while (domainIsRunning(name)) {
    if (Date.now() > deadline) {
      virsh("destroy", name); // forced power-off of the throwaway build VM; its disk is kept
      throw new Error(`build VM still running after ${timeoutMinutes} min; console: ${consoleLog}`);
    }
    await sleep(POLL_INTERVAL_MS);
  }
};

const publishImage = ({ overlay, statusDisk, successMarker, target, manifestPath, manifest, pool }) => {
  const status = readFileSync(statusDisk, "utf8").replace(/\0+$/, "");
  if (!status.includes(successMarker)) {
    // IMG-R5: nothing published; the overlay and the status stay for inspection.
    renameSync(overlay, overlay.replace(/\.qcow2$/, ".failed.qcow2"));
    renameSync(statusDisk, statusDisk.replace(/\.raw$/, ".failed.raw"));
    const failure = status.split("\n").find((line) => line.includes("NBS-BUILD-FAILED")) ?? "no result on the status disk (the build stopped before reporting: see the console log with sudo)";
    throw new Error(`build failed: ${failure.trim()}`);
  }
  // IMG-D2: flattened into a standalone file, so it never depends on the upstream image.
  tool("qemu-img", ["convert", "-q", "-O", "qcow2", overlay, target]);
  chmodSync(target, 0o444);
  writeFileSync(manifestPath, `${JSON.stringify({ ...manifest, buildResult: status.trim() }, null, 2)}\n`, { mode: 0o444 });
  rmSync(overlay); // this build's own intermediate disk, now copied into the image
  rmSync(statusDisk); // its one line is now the manifest's buildResult
  virsh("pool-refresh", pool);
};

/** Applies one action of the base-image plan. */
export const applyImageAction = async (action) => {
  switch (action.type) {
    case "downloadImage":
      return downloadVerified(action);
    case "writeSeed":
      return writeSeed(action);
    case "createOverlay":
      return createOverlay(action);
    case "runBuildVm":
      return runBuildVm(action);
    case "publishImage":
      return publishImage(action);
    default:
      throw new Error(`unknown action type: ${action.type}`);
  }
};
