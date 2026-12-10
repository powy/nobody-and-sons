// I/O side of the VM scripts: downloads, disk images, libvirt (docs/architecture.md: thin shell).
// Runs as the user, through qemu:///system (group libvirt); never needs root.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, chmodSync, createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statfsSync, writeFileSync } from "node:fs";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { join } from "node:path";
import { SECURE_PATH } from "./host.mjs";
import { RESEED_CHECK_COMMAND, filterXmlArgs, reseedTryTimeoutMs, reseedWaitOutcome, vmNetworkArg } from "./create-vm-plan.mjs";
import { gib } from "./plan.mjs";
import { sshWaitHint, vmSshOptions } from "./vm-content.mjs";

export { LIBVIRT_URI } from "./layout.mjs";
import { LIBVIRT_URI } from "./layout.mjs";

const DOWNLOAD_TIMEOUT_MS = 60 * 60 * 1000;
const POLL_INTERVAL_MS = 15 * 1000;

// VM-D5: SSH_AUTH_SOCK is passed on so that ssh can use the keys loaded in your ssh-agent. Also used by nbs (CMD-F15).
export const toolEnvironment = () => ({
  PATH: SECURE_PATH,
  LANG: "C.UTF-8",
  HOME: process.env.HOME,
  ...(process.env.SSH_AUTH_SOCK ? { SSH_AUTH_SOCK: process.env.SSH_AUTH_SOCK } : {}),
});

/** Runs a tool with SECURE_PATH and returns its output (stderr goes to the console). */
export const tool = (command, args, { capture = true, quiet = false, timeoutMs } = {}) =>
  execFileSync(command, args, {
    encoding: "utf8",
    env: toolEnvironment(),
    stdio: ["ignore", capture ? "pipe" : "inherit", quiet ? "pipe" : "inherit"],
    ...(timeoutMs ? { timeout: timeoutMs } : {}),
  });

/** Most output kept from one streamed command, in the log and in memory; past it, the command is stopped. */
const STREAM_MAX_BYTES = 10 * 1024 ** 2;
/** Most stdout returned to the caller (only checks read it). */
const CAPTURE_MAX_BYTES = 64 * 1024;

/**
 * Runs a tool whose output comes from a VM (VM-D16): each chunk is made printable, then shown and appended to
 * logFile. Stopped after timeoutMs, or past STREAM_MAX_BYTES. Resolves with {status, stdout, stderr, stopped},
 *  stdout and stderr keep their last CAPTURE_MAX_BYTES.
 * @param {string} command
 * @param {string[]} args
 * @param {{logFile: string, timeoutMs: number, clean: (text: string) => string}} options
 */
export const toolStreamed = (command, args, { logFile, timeoutMs, clean }) =>
  new Promise((resolve, reject) => {
    const child = spawn(command, args, { env: toolEnvironment(), stdio: ["ignore", "pipe", "pipe"] });
    const kept = { stdout: "", stderr: "" };
    let total = 0;
    let stopped = null;
    const stop = (reason) => {
      if (stopped) return;
      stopped = reason;
      appendFileSync(logFile, `\n[stopped: ${reason}]\n`);
      child.kill("SIGTERM");
      // A child that ignores SIGTERM must not keep the run waiting (the limits exist for that).
      setTimeout(() => child.kill("SIGKILL"), 10 * 1000).unref();
    };
    const timer = setTimeout(() => stop(`no end after ${Math.round(timeoutMs / 60000)} min`), timeoutMs);
    const onData = (name, console) => (chunk) => {
      total += chunk.length;
      if (total > STREAM_MAX_BYTES) return stop(`more than ${STREAM_MAX_BYTES / 1024 ** 2} MiB of output`);
      const text = clean(chunk.toString("utf8"));
      console.write(text);
      appendFileSync(logFile, text);
      kept[name] = (kept[name] + text).slice(-CAPTURE_MAX_BYTES); // the end: checks read the last line
    };
    child.stdout.on("data", onData("stdout", process.stdout));
    child.stderr.on("data", onData("stderr", process.stderr));
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (status) => {
      clearTimeout(timer);
      resolve({ status, ...kept, stopped });
    });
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

const POLL_ERRORS_TOLERATED = 4;

// A transient domain disappears when it powers off; any other virsh error (libvirtd restarting) is retried.
const domainIsRunning = (name, consecutiveErrors = 0) => {
  try {
    return tool("virsh", ["--connect", LIBVIRT_URI, "domstate", name], { quiet: true }).trim() !== "shut off";
  } catch (error) {
    if (/failed to get domain|Domain not found/i.test(String(error.stderr))) return false;
    if (consecutiveErrors >= POLL_ERRORS_TOLERATED) throw new Error(`cannot ask libvirt about ${name}: ${String(error.stderr).trim()}`);
    execFileSync("sleep", ["5"]);
    return domainIsRunning(name, consecutiveErrors + 1);
  }
};

const STATUS_DISK_BYTES = 1024 * 1024;

const bootAndWait = async ({ name, overlay, seedIso, statusDisk, statusSerial, consoleLog, osVariant, memoryMiB, vcpus, timeoutMinutes }) => {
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
      virsh("destroy", name); // forced power-off of the throwaway build VM; build-base-image's cleanup removes its files
      throw new Error(`build VM still running after ${timeoutMinutes} min; console: ${consoleLog}`);
    }
    await sleep(POLL_INTERVAL_MS);
  }
};

// IMG-R18: a failed build's files are removed by build-base-image's cleanup (ops/lib/image-pool.mjs), whatever failed.
const publishImage = ({ overlay, statusDisk, seedDir, seedIso, successMarker, target, manifestPath, manifest, pool }) => {
  const status = readFileSync(statusDisk, "utf8").replace(/\0+$/, "");
  if (!status.includes(successMarker)) {
    const failure = status.split("\n").find((line) => line.includes("NBS-BUILD-FAILED")) ?? "no result on the status disk (the build stopped before reporting: see the console log with sudo)";
    throw new Error(`build failed: ${failure.trim()}`);
  }
  // IMG-D2: flattened into a standalone file, so it never depends on the upstream image.
  // Written under a temporary name: the final name appears last, complete, read-only, with its manifest.
  const partial = `${target}.part`;
  try {
    tool("qemu-img", ["convert", "-q", "-O", "qcow2", overlay, partial]);
    chmodSync(partial, 0o444);
    writeFileSync(manifestPath, `${JSON.stringify({ ...manifest, buildResult: status.trim() }, null, 2)}\n`, { mode: 0o444 });
    renameSync(partial, target);
  } finally {
    rmSync(partial, { force: true });
  }
  rmSync(overlay); // this build's own intermediate disk, now copied into the image
  rmSync(statusDisk); // its one line is now the manifest's buildResult
  if (seedDir) rmSync(seedDir, { recursive: true, force: true }); // IMG-R18: the build VM is gone; the seed holds the kit's archive
  if (seedIso) rmSync(seedIso, { force: true });
  virsh("pool-refresh", pool);
};

/** Free space for an unprivileged user in the filesystem holding path. */
export const freeBytesOf = (path) => {
  const stats = statfsSync(path);
  return stats.bavail * stats.bsize;
};

// IMG-R16: measured again after the prune, before the build makes any file.
const checkFreeSpace = ({ path, needBytes }) => {
  const free = freeBytesOf(path);
  if (free < needBytes) throw new Error(`only ${gib(free)} free in ${path} after pruning; a build needs ${gib(needBytes)}: free space there by hand, then run again (nothing of this build was made)`);
};

const sha256OfFile = async (path) => {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
};

const verifyImage = async ({ path, sha256 }) => {
  const actual = await sha256OfFile(path);
  if (actual !== sha256) throw new Error(`${path} does not match its pinned SHA-256 (expected ${sha256}, got ${actual}): move it away and run again to download it`);
};

// VM-R1, R2: a persistent VM, its disk an overlay with discard (the file shrinks when the guest trims).
// ADR-0009: started with the host only when the plan says so (never, today).
// VM-R13: its interface filtered (clean-traffic).
const defineVm = ({ name, disk, seedIso, memoryMiB, vcpus, osVariant, cpu, autostart, filter, filterParameters }) => {
  tool(
    "virt-install",
    [
      "--connect", LIBVIRT_URI,
      "--name", name,
      "--import",
      ...(autostart ? ["--autostart"] : []),
      "--memory", String(memoryMiB),
      "--vcpus", String(vcpus),
      "--cpu", cpu,
      "--os-variant", osVariant,
      "--disk", `path=${disk},format=qcow2,bus=virtio,discard=unmap`,
      "--disk", `path=${seedIso},device=cdrom`,
      "--network", vmNetworkArg(filter),
      ...filterXmlArgs(filterParameters),
      "--graphics", "none",
      "--console", "pty,target_type=serial",
      "--noautoconsole",
    ],
    { capture: false },
  );
};


/** The VM's IPv4 address from libvirt's DHCP leases, or null. */
export const domainAddress = (name) => {
  try {
    return tool("virsh", ["--connect", LIBVIRT_URI, "domifaddr", name, "--source", "lease"], { quiet: true }).match(/ipv4\s+([0-9.]+)\/\d+/)?.[1] ?? null;
  } catch {
    return null;
  }
};

// VM-R3, VM-D1: the push key is generated inside the VM; only its public half is copied out, over SSH with your own key.
// The VM's host key is recorded on first contact, on the host's own bridge (trust on first use, local network only).
const waitForVm = async ({ name, pushKeyFile, knownHostsFile, timeoutMinutes }) => {
  const deadline = Date.now() + timeoutMinutes * 60 * 1000;
  const shown = new Set();
  for (;;) {
    const address = domainAddress(name);
    if (address) {
      try {
        if (!existsSync(knownHostsFile)) {
          const keys = tool("ssh-keyscan", ["-T", "5", "-t", "ed25519", address], { quiet: true });
          if (keys.trim()) writeFileSync(knownHostsFile, keys, { mode: 0o644 });
        }
        if (existsSync(knownHostsFile)) {
          const pushKey = tool("ssh", [...vmSshOptions(knownHostsFile), `agent@${address}`, "cat .ssh/nbs_push.pub"], { quiet: true });
          if (/^ssh-ed25519 /.test(pushKey)) {
            writeFileSync(pushKeyFile, pushKey, { mode: 0o644 });
            console.log(`  ${name} answers at ${address}`);
            return;
          }
        }
      } catch (error) {
        // Not up yet, or its first boot is still running: wait, but say why once per kind of error (VM-D5).
        const hint = sshWaitHint(String(error.stderr ?? ""));
        if (hint && !shown.has(hint)) {
          shown.add(hint);
          console.log(`  ${name} answers at ${address}: ${hint}; still waiting`);
        }
      }
    }
    if (Date.now() > deadline) throw new Error(`${name} did not answer over SSH within ${timeoutMinutes} min: virsh console ${name} shows its boot`);
    await sleep(POLL_INTERVAL_MS);
  }
};

/**
 * VM-D5: whether ssh can use your key without a terminal: it has no passphrase, or ssh-agent holds it.
 * null when it can't be told (ssh-keygen or ssh-add missing: the scripts' missing-tools stop says so).
 * @param {string} publicKeyPath e.g. ~/.ssh/id_ed25519.pub
 * @param {Record<string, string|null>} commands found commands
 */
export const userKeyUsable = (publicKeyPath, commands) => {
  if (!commands["ssh-keygen"] || !commands["ssh-add"]) return null;
  const attempt = (read, fallback) => {
    try {
      return read();
    } catch {
      return fallback;
    }
  };
  const privateKey = publicKeyPath.replace(/\.pub$/, "");
  if (attempt(() => (tool("ssh-keygen", ["-y", "-P", "", "-f", privateKey], { quiet: true }), true), false)) return true;
  const fingerprint = attempt(() => tool("ssh-keygen", ["-lf", publicKeyPath], { quiet: true }).split(" ")[1], null);
  const loaded = attempt(() => tool("ssh-add", ["-l"], { quiet: true }), "");
  return Boolean(fingerprint) && loaded.includes(fingerprint);
};

// VM-R17: the old seed is renamed aside (same folder), never deleted.
const keepOldSeed = ({ moves }) => {
  for (const { from, to } of moves) renameSync(from, to);
};

const startVm = ({ name }) => {
  tool("virsh", ["--connect", LIBVIRT_URI, "start", name], { quiet: true });
};

// VM-R17, VM-D23: logs in with the new key alone, against the recorded host keys (never rewritten), until the VM holds
// that key alone and its push key is the recorded one; a different host key or push key ends the wait at once.
const waitForReseed = async ({ name, knownHostsFile, pushKeyFile, userKeyFile, userPublicKey, timeoutMinutes }) => {
  const deadline = Date.now() + timeoutMinutes * 60 * 1000;
  const pushKey = readFileSync(pushKeyFile, "utf8");
  const shown = new Set();
  for (;;) {
    const address = domainAddress(name);
    if (address) {
      const result = (() => {
        try {
          return { ok: true, stdout: tool("ssh", [...vmSshOptions(knownHostsFile), "-o", "IdentitiesOnly=yes", "-i", userKeyFile, `agent@${address}`, RESEED_CHECK_COMMAND], { quiet: true, timeoutMs: reseedTryTimeoutMs(deadline - Date.now()) }) };
        } catch (error) {
          return { ok: false, stderr: String(error.stderr ?? error.message) };
        }
      })();
      const outcome = reseedWaitOutcome(result, { userPublicKey, pushKey });
      if (outcome.done) {
        console.log(`  ${name} answers at ${address} with your new key`);
        return;
      }
      if (outcome.fail) throw new Error(`${name} at ${address}: ${outcome.fail}`);
      if (outcome.wait && !shown.has(outcome.wait)) {
        shown.add(outcome.wait);
        console.log(`  ${name} answers at ${address}: ${outcome.wait}; still waiting`);
      }
    }
    if (Date.now() > deadline) throw new Error(`${name} did not answer with your new key within ${timeoutMinutes} min: virsh console ${name} shows its boot`);
    await sleep(POLL_INTERVAL_MS);
  }
};

/** Applies one action of the create-vm plan. */
export const applyVmAction = async (action) => {
  switch (action.type) {
    case "writeSeed":
      return writeSeed(action);
    case "createOverlay":
      return createOverlay(action);
    case "defineVm":
      return defineVm(action);
    case "waitForVm":
      return waitForVm(action);
    case "keepOldSeed":
      return keepOldSeed(action);
    case "startVm":
      return startVm(action);
    case "waitForReseed":
      return waitForReseed(action);
    default:
      throw new Error(`unknown action type: ${action.type}`);
  }
};

/** Applies one action of the base-image plan. */
export const applyImageAction = async (action) => {
  switch (action.type) {
    case "verifyImage":
      return verifyImage(action);
    case "downloadImage":
      return downloadVerified(action);
    case "writeSeed":
      return writeSeed(action);
    case "createOverlay":
      return createOverlay(action);
    case "runBuildVm":
      return bootAndWait(action);
    case "checkFreeSpace":
      return checkFreeSpace(action);
    case "publishImage":
      return publishImage(action);
    default:
      throw new Error(`unknown action type: ${action.type}`);
  }
};

const virshQuiet = (args) => spawnSync("virsh", ["--connect", LIBVIRT_URI, ...args], { encoding: "utf8", env: { PATH: SECURE_PATH, LANG: "C.UTF-8" }, stdio: ["ignore", "pipe", "pipe"] });

/**
 * A VM's state as virsh names it ("shut off", "running"…); null when libvirt has no such domain; "unknown" when
 * libvirt can't tell (a stop for the callers: fails closed). virsh prints "failed to get domain" for a missing domain
 * and for a lost connection alike, so the domain is first looked for in the full list.
 */
export const domainState = (name) => {
  const list = virshQuiet(["list", "--all", "--name"]);
  if (list.status !== 0) return "unknown";
  if (!list.stdout.split("\n").map((line) => line.trim()).includes(name)) return null;
  const state = virshQuiet(["domstate", name]);
  return state.status === 0 && state.stdout.trim() ? state.stdout.trim() : "unknown";
};
