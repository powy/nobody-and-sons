// The I/O of the VM files' move into vms/ (spec docs/specs/LAY-layout.md, LAY-R8, LAY-Q6, LAY-S5b; from WS-S5c): what
// planVmFilesMove and planDropPoolKey need, and their actions. libvirt is reached through one function (virsh), so the
// tests give a stub; qemu-img is run for real.
import { execFileSync, spawnSync } from "node:child_process";
import { closeSync, constants, fchmodSync, lstatSync, mkdtempSync, openSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { parsePoolPath } from "./base-image-plan.mjs";
import { applyAction, observePath, readAccounts, SECURE_PATH, walkTo } from "./host.mjs";
import { INSTANCE_POOL, LIBVIRT_URI, vmName } from "./layout.mjs";
import { lockHolder, POOL_LOCK, releasePoolLock, takePoolLock } from "./pool-lock.mjs";
import { bootId, startTimeOf } from "./proc.mjs";
import { fromPoolStops, planVmFilesMove, vmFilesToMove, vmsFolder } from "./vm-files-move.ts";

type Config = { hostName?: string; root: string; layout?: string; libvirtPool: string; projects: Array<{ name: string }> };
type Action = Record<string, unknown>;
/** The names of a file's owner and group (host.mjs's readAccounts): the tests, unprivileged, give their own. */
type Accounts = { userName: (uid: number) => string; groupName: (gid: number) => string };
/** virsh with these arguments (and its standard input): its output, or a throw carrying its stderr. */
export type Virsh = (args: string[], input?: string) => string;

const ENV = { PATH: SECURE_PATH, LANG: "C.UTF-8" };
const TOOL_TIMEOUT_MS = 120_000;

/**
 * The real virsh, on the system connection. Its input, when given, is a file of this process's own (in a fresh 0700
 * folder) opened as its standard input: Node's pipes are sockets, which virsh can't open as /dev/stdin (ENXIO).
 */
export const systemVirsh: Virsh = (args, input) => {
  const command = ["--connect", LIBVIRT_URI, ...args];
  if (input === undefined) return execFileSync("virsh", command, { encoding: "utf8", env: ENV, stdio: ["ignore", "pipe", "pipe"], timeout: TOOL_TIMEOUT_MS });
  const folder = mkdtempSync(join(tmpdir(), "nbs-virsh-"));
  const path = join(folder, "input.xml");
  try {
    writeFileSync(path, input, { mode: 0o600, flag: "wx" });
    const descriptor = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      return execFileSync("virsh", command, { encoding: "utf8", env: ENV, stdio: [descriptor, "pipe", "pipe"], timeout: TOOL_TIMEOUT_MS });
    } finally {
      closeSync(descriptor);
    }
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
};

const errorText = (error: unknown) => String((error as { stderr?: unknown }).stderr ?? "").trim() || (error as Error).message;
const firstLine = (error: unknown) => errorText(error).split("\n").filter(Boolean).at(-1) ?? "failed";
const NOT_FOUND = /storage pool not found|no storage pool with matching name/i;

/** A pool's folder: {folder}, {missing}, or {error}. */
const poolFolderOf = (virsh: Virsh, pool: string): { folder: string } | { missing: true } | { error: string } => {
  try {
    const folder = parsePoolPath(virsh(["pool-dumpxml", pool]));
    return folder ? { folder } : { error: "its definition names no folder" };
  } catch (error) {
    return NOT_FOUND.test(errorText(error)) ? { missing: true } : { error: firstLine(error) };
  }
};

const kindOf = (path: string): { kind: string; dev?: number } => {
  try {
    const stat = lstatSync(path);
    return { kind: stat.isSymbolicLink() ? "link" : stat.isDirectory() ? "dir" : "other", dev: stat.dev };
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return { kind: code === "ENOENT" || code === "ENOTDIR" ? "missing" : "unreadable" };
  }
};

/** A disk's backing path as written in its header (never opened: the file may have moved already). */
const diskBacking = (path: string): { backing: string | null } | { error: string } => {
  try {
    if (!lstatSync(path).isFile()) return { error: "a link or not a file" };
    const info = JSON.parse(execFileSync("qemu-img", ["info", "-U", "--output=json", path], { encoding: "utf8", env: ENV, stdio: ["ignore", "pipe", "pipe"], timeout: TOOL_TIMEOUT_MS }));
    return { backing: info["backing-filename"] ?? null };
  } catch (error) {
    return { error: firstLine(error) };
  }
};

/** A pool folder's lock: its live holder, null when free, "unknown" when unread. */
const lockIn = (folder: string) => {
  let text: string;
  try {
    text = readFileSync(join(folder, POOL_LOCK), "utf8");
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return code === "ENOENT" || code === "ENOTDIR" ? null : "unknown";
  }
  return lockHolder(text, { bootId: bootId(), startTimeOf });
};

const selinuxOf = (vms: string) => {
  let enforcing = false;
  try {
    enforcing = readFileSync("/sys/fs/selinux/enforce", "utf8").trim() === "1";
  } catch {
    enforcing = false;
  }
  if (!enforcing) return { enforcing, vmsType: null };
  const label = spawnSync("stat", ["-c", "%C", "--", vms], { encoding: "utf8", env: ENV });
  return { enforcing, vmsType: label.status === 0 ? (label.stdout.trim().split(":")[2] ?? null) : null };
};

const listDomains = (virsh: Virsh) => virsh(["list", "--all", "--name"]).split("\n").map((line) => line.trim()).filter(Boolean);

/**
 * LAY-R8: the facts planVmFilesMove needs. heldLocks: this run holds the pools' locks itself (read as free).
 */
export const observeVmFilesMove = (config: Config, fromPool: string, { virsh = systemVirsh, heldLocks = false, accounts = readAccounts() as Accounts }: { virsh?: Virsh; heldLocks?: boolean; accounts?: Accounts } = {}): Record<string, unknown> => {
  if (fromPoolStops(config, fromPool).length) return { fromPool };
  const oldPool = poolFolderOf(virsh, fromPool);
  const vms = vmsFolder(config);
  const nbs = poolFolderOf(virsh, INSTANCE_POOL);
  const nbsPool = "folder" in nbs ? { defined: true, folder: nbs.folder } : "missing" in nbs ? { defined: false } : { defined: true, folder: null, error: nbs.error };
  if (!("folder" in oldPool)) return { fromPool, oldPool };
  const old = oldPool.folder;
  const oldFolder = kindOf(old);
  const seen = observePath(vms, accounts);
  const vmsKind = kindOf(vms);
  const vmsFacts = vmsKind.kind === "dir" ? { kind: "dir", owner: seen.owner, group: seen.group, mode: seen.mode, dev: vmsKind.dev } : { kind: vmsKind.kind };
  const entries = (folder: string, kind: string) => (kind === "dir" ? readdirSync(folder).sort() : []);
  const oldEntries = entries(old, oldFolder.kind);
  const newEntries = entries(vms, vmsKind.kind);
  const disks = Object.fromEntries([...oldEntries.map((name) => join(old, name)), ...newEntries.map((name) => join(vms, name))].filter((path) => path.endsWith(".qcow2")).map((path) => [path, diskBacking(path)]));
  const declared = new Set(config.projects.map((project) => vmName(project.name)));
  let names: string[] = [];
  let listError: string | null = null;
  try {
    names = listDomains(virsh);
  } catch (error) {
    listError = firstLine(error);
  }
  const domainFacts = (name: string) => {
    try {
      const xml = virsh(["dumpxml", "--inactive", name]);
      if (!declared.has(name)) return { xml, managedSave: false, snapshots: 0 };
      const managedSave = /^Managed save:\s+yes$/m.test(virsh(["dominfo", name]));
      const snapshots = virsh(["snapshot-list", "--name", name]).split("\n").filter((line) => line.trim()).length;
      return { xml, managedSave, snapshots };
    } catch (error) {
      return { error: firstLine(error) };
    }
  };
  const domains = listError ? { "(the domains)": { error: listError } } : Object.fromEntries(names.map((name) => [name, domainFacts(name)]));
  const vmStates = Object.fromEntries(
    config.projects.map((project) => {
      const name = vmName(project.name);
      if (listError) return [project.name, "unknown"];
      if (!names.includes(name)) return [project.name, null];
      try {
        return [project.name, virsh(["domstate", name]).trim() || "unknown"];
      } catch {
        return [project.name, "unknown"];
      }
    }),
  );
  return {
    fromPool,
    oldPool,
    oldFolder,
    vms: vmsFacts,
    rootDev: kindOf(config.root).dev,
    nbsPool,
    selinux: selinuxOf(vms),
    oldEntries,
    newEntries,
    disks,
    domains,
    vmStates,
    poolLocks: heldLocks ? { old: null, nbs: null } : { old: oldFolder.kind === "dir" ? lockIn(old) : null, nbs: nbsPool.defined && nbsPool.folder ? lockIn(nbsPool.folder) : null },
  };
};

const isLinkOrNotFile = (path: string) => {
  try {
    return !lstatSync(path).isFile();
  } catch {
    return true;
  }
};

/** LAY-R3: an action's paths opened through their walks (never a link on the way); closed after, whatever happens. */
const throughWalks = (action: Action, body: (paths: { from: string; to: string }) => void) => {
  const opened: number[] = [];
  try {
    const target = action.walkFrom === undefined ? null : walkTo(action.walkFrom as string, action.to as string);
    if (target) opened.push(target.descriptor);
    const source = action.sourceWalkFrom === undefined ? null : walkTo(action.sourceWalkFrom as string, action.from as string);
    if (source) opened.push(source.descriptor);
    const from = source?.path ?? (action.from as string);
    const to = target?.path ?? (action.to as string);
    try {
      body({ from, to });
    } catch (error) {
      const real = [[source?.path, action.from], [target?.path, action.to]].reduce((text, [through, path]) => (through ? text.split(through as string).join(path as string) : text), String((error as Error).message));
      throw new Error(real);
    }
  } finally {
    for (const descriptor of opened) closeSync(descriptor);
  }
};

const exists = (path: string) => {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
};

/** LAY-R8: applies one action of planVmFilesMove's plan. */
export const applyVmFilesAction = async (action: Action, options: { virsh?: unknown } = {}): Promise<void> => {
  const virsh = (options.virsh ?? systemVirsh) as Virsh;
  switch (action.type) {
    case "moveVmFile":
      return throughWalks(action, ({ from, to }) => {
        // rename(2) replaces a file silently: the target must still be missing; the source never a link.
        if (exists(to)) throw new Error(`${action.to} appeared since the plan: nothing moved, run again`);
        if (!exists(from)) throw new Error(`${action.from} is gone since the plan: nothing moved, run again`);
        if (lstatSync(from).isSymbolicLink()) throw new Error(`${action.from} is a link since the plan: nothing moved`);
        try {
          renameSync(from, to);
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === "EXDEV") throw new Error(`${action.from} and ${action.to} are on different mounts (a bind mount?): nothing moved (LAY-D11)`);
          throw error;
        }
      });
    case "rebaseDisk": {
      const disk = action.disk as string;
      if (isLinkOrNotFile(disk)) throw new Error(`${disk} is a link or not a file: never followed`);
      // -u: the header only (the backing file's content is the same, only its path changed).
      execFileSync("qemu-img", ["rebase", "-u", "-f", "qcow2", "-b", action.backing as string, "-F", action.format as string, disk], { env: ENV, stdio: ["ignore", "pipe", "pipe"], timeout: TOOL_TIMEOUT_MS });
      return;
    }
    case "defineDomain": {
      for (const file of action.files as string[]) if (isLinkOrNotFile(file)) throw new Error(`${file} is a link or not a file: the definition isn't given to libvirt`);
      virsh(["define", "/dev/stdin"], action.xml as string);
      return;
    }
    case "labelTree": {
      const walked = walkTo(action.walkFrom as string, action.path as string);
      let folder: number | undefined;
      try {
        // vms/ itself opened without following a link: restorecon gets that folder, never where a link points.
        try {
          folder = openSync(walked.path, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
        } catch {
          throw new Error(`${action.path} is a link or not a folder: never followed`);
        }
        // The child gets the folder as its fd 3 (it can't use this process's descriptors).
        const result = spawnSync("restorecon", ["-R", "/proc/self/fd/3"], { encoding: "utf8", env: ENV, stdio: ["ignore", "pipe", "pipe", folder] });
        if (result.status !== 0) throw new Error(`restorecon -R ${action.path} failed: ${(result.stderr || result.error?.message || "").trim()}`);
      } finally {
        if (folder !== undefined) closeSync(folder);
        closeSync(walked.descriptor);
      }
      return;
    }
    default:
      await applyAction(action);
  }
};

/** The plan's actions in words. */
export const describeVmFilesAction = (action: Action): string => {
  switch (action.type) {
    case "createDir":
      return `create ${action.path} (root:libvirt 2775, the instance pool's folder)`;
    case "moveVmFile":
      return `rename ${action.from} to ${action.to}`;
    case "rebaseDisk":
      return `qemu-img rebase -u ${action.disk}: its backing file's path set to ${action.backing} (the header only)`;
    case "defineDomain":
      return `virsh define ${action.name}, its files at their new paths (${(action.files as string[]).join(", ")})`;
    case "labelTree":
      return `restorecon -R ${action.path} (SELinux: a renamed file keeps its old label)`;
    case "replaceHostFile":
      return `remove libvirt.pool from ${action.path} (the old file kept as ${action.backup})`;
    default:
      return String(action.type);
  }
};

/**
 * LAY-R8 (review of the LAY-S5b tests, B3): the move as root runs it: a real run takes the old pool's lock, and nbs's
 * when that pool is defined, before it observes, and holds them to its last action; a dry run takes none and changes
 * nothing.
 */
export const moveVmFiles = async (
  config: Config,
  fromPool: string,
  { virsh = systemVirsh, dryRun, now, say = () => {}, accounts }: { virsh?: Virsh; dryRun: boolean; now: Date; say?: (line: string) => void; accounts?: Accounts },
): Promise<{ ok: boolean; plan?: { stops: string[]; actions: Action[]; notes: string[] }; error: string }> => {
  const early = fromPoolStops(config, fromPool);
  if (early.length) return { ok: false, error: early.join("\n") };
  if (dryRun) {
    const plan = planVmFilesMove(config, observeVmFilesMove(config, fromPool, { virsh, accounts }));
    return { ok: plan.stops.length === 0, plan, error: plan.stops.join("\n") };
  }
  const old = poolFolderOf(virsh, fromPool);
  const nbs = poolFolderOf(virsh, INSTANCE_POOL);
  const folders = ["folder" in old ? old.folder : null, "folder" in nbs ? nbs.folder : null].filter((folder): folder is string => folder !== null && kindOf(folder).kind === "dir");
  const taken: string[] = [];
  try {
    for (const folder of folders) {
      const lock = takePoolLock(folder, "move-vm-files", now);
      if (!lock.ok) {
        if ("stuck" in lock) return { ok: false, error: String(lock.stuck) };
        const holder = (lock as { holder?: { what: string; pid: unknown; started: string } }).holder ?? { what: "another run", pid: "?", started: "?" };
        return { ok: false, error: `the pool's lock in ${folder} is held: locked by ${holder.what} (pid ${holder.pid}, since ${holder.started}): wait for it to end, then run again` };
      }
      taken.push(folder);
    }
    const plan = planVmFilesMove(config, observeVmFilesMove(config, fromPool, { virsh, heldLocks: true, accounts }));
    if (plan.stops.length) return { ok: false, plan, error: plan.stops.join("\n") };
    for (const action of plan.actions) {
      say(`+ ${describeVmFilesAction(action)}`);
      await applyVmFilesAction(action, { virsh });
    }
    return { ok: true, plan, error: "" };
  } catch (error) {
    return { ok: false, error: (error as Error).message };
  } finally {
    for (const folder of taken) releasePoolLock(folder);
  }
};

// ---- LAY-D12: libvirt.pool dropped from the host file, as the user ----

/** LAY-D12: the facts planDropPoolKey needs: the host file, its backup, and whether anything is left to move. */
export const observeDropPoolKey = (config: Config, fromPool: string, path: string, { virsh = systemVirsh }: { virsh?: Virsh } = {}): Record<string, unknown> => {
  let hostFile: Record<string, unknown>;
  try {
    const stat = lstatSync(path);
    if (!stat.isFile()) throw Object.assign(new Error("a link or not a file"), { code: "ELINK" });
    hostFile = { path, text: readFileSync(path, "utf8"), mode: stat.mode & 0o7777 };
  } catch (error) {
    hostFile = { path, error: (error as NodeJS.ErrnoException).code ?? (error as Error).message };
  }
  const backupPath = `${path}.before-lay-s5b`;
  const backup = exists(backupPath) ? { exists: true, same: "text" in hostFile && readFileSync(backupPath, "utf8") === hostFile.text } : { exists: false };
  let remaining: Record<string, unknown>;
  try {
    const old = poolFolderOf(virsh, fromPool);
    if ("error" in old) throw new Error(old.error);
    if ("missing" in old) remaining = { files: [], domains: [] };
    else {
      const files = vmFilesToMove(config, readdirSync(old.folder)).sort().map((name) => join(old.folder, name));
      const declared = config.projects.map((project) => vmName(project.name));
      const names = listDomains(virsh).filter((name) => declared.includes(name));
      const domains = names.filter((name) => virsh(["dumpxml", "--inactive", name]).includes(`${old.folder}/`));
      remaining = { files, domains };
    }
  } catch (error) {
    remaining = { error: firstLine(error) };
  }
  return { fromPool, hostFile, backup, remaining };
};

/** LAY-D12: the host file written whole (a temporary file renamed into place), its mode kept, the old file kept beside it. */
export const applyHostFileAction = async (action: Action): Promise<void> => {
  if (action.type !== "replaceHostFile") throw new Error(`unknown action type: ${action.type}`);
  const path = action.path as string;
  const backup = action.backup as string;
  const current = readFileSync(path, "utf8");
  if (current !== action.before) throw new Error(`${path} changed since the plan: nothing written, run again`);
  if (!exists(backup)) writeWhole(backup, current, action.mode as number);
  writeWhole(path, action.text as string, action.mode as number);
};

const writeWhole = (path: string, text: string, mode: number) => {
  const temporary = join(dirname(path), `.${basename(path)}.nbs-write-${process.pid}.tmp`);
  rmSync(temporary, { force: true });
  const descriptor = openSync(temporary, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
  try {
    writeFileSync(descriptor, text);
    fchmodSync(descriptor, mode);
  } finally {
    closeSync(descriptor);
  }
  renameSync(temporary, path);
};
