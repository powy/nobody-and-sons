// The VM files' and base images' move into vms/, the instance pool's folder (spec docs/specs/LAY-layout.md, LAY-R8,
// LAY-Q6, LAY-S5b; from WS-R10, WS-S5c), and libvirt.pool dropped from the host file once every file has moved (LAY-Q6
// by: user, LAY-D12 by: agent, the director) (pure).
// LAY-D11: a rename only (LAY-Q6 puts the root on the pool's disk): another filesystem stops, never a copy.
// LAY-D14: what moves, by name: the base images' files and each declared project's VM files (with the seeds a re-seed
// kept aside, VM-R17); nothing else of the pool.
// LAY-D15: SELinux: vms/ relabelled when its rule is in place (vms/ labelled) and the run changes something or
// restorecon's dry run would change a label in vms/; a vms/ made now is install-host's to label.
// LAY-D16 (by: agent, the director): the root may be inside the old pool's folder (LAY-Q6 puts it on the pool's disk):
// a path under vms/ is never the old folder's; the old folder inside vms/ stops.
import { basename, dirname, join } from "node:path";
import { INSTANCE_POOL, KEPT_SEED_FILE, isBaseImageFile, splitFolders, usesWorkspaces, vmFiles, vmName } from "./layout.mjs";
import { LIBVIRT_NAME } from "./config.mjs";
import { NOT_SPLIT } from "./move-workspace-plan.mjs";
import { POOL_LOCK } from "./pool-lock.mjs";

type Config = { hostName?: string; root: string; layout?: string; libvirtPool: string; projects: Array<{ name: string }> };
type Action = Record<string, unknown>;
type Plan = { stops: string[]; actions: Action[]; notes: string[] };
type Lock = null | "unknown" | { what: string; pid: number | string; started: string };

const VMS_FOLDER = { owner: "root", group: "libvirt", mode: 0o2775 };
const IMAGE_LABEL = "virt_image_t";
/** A failed build's overlay (IMG-R18 removes it; a leftover backs on the upstream image, which stays). */
const isBuildOverlay = (name: string) => isBaseImageFile(name) && name.endsWith(".build.qcow2");
/** A project VM's file (layout's vmFiles): the VM's name in group 1 (as prune's removed-vms target reads it). */
const VM_FILE = /^nbs-([a-z][a-z0-9-]*)\.(qcow2|seed|seed\.iso|push\.pub|known_hosts)$/;

const stopped = (stops: string[]): Plan => ({ stops, actions: [], notes: [] });
const octal = (mode: number) => mode.toString(8);

/** LAY-R2: the instance pool's folder, vms/, whatever the host file names. */
export const vmsFolder = (config: { root: string }): string => splitFolders(config.root).vms;

/** The host file's path in the checkout, as the user knows it. */
const hostFileName = (config: Config) => `config/hosts/${config.hostName}.json`;

/**
 * LAY-D14: the names of the pool's entries that move: the base images' files, each declared project's VM files, and
 * the seeds a re-seed of that VM kept aside (VM-R17, .bak-<stamp>: they go with the VM, as project-remove takes them).
 */
export const vmFilesToMove = (config: Config, names: string[]): string[] => {
  const ours = new Set(config.projects.flatMap((project) => Object.entries(vmFiles("", project.name)).filter(([key]) => key !== "name").map(([, path]) => basename(path))));
  const declared = new Set(config.projects.map((project) => vmName(project.name)));
  const keptSeed = (name: string) => declared.has(KEPT_SEED_FILE.exec(name)?.[1] ?? "");
  return names.filter((name) => ours.has(name) || keptSeed(name) || (isBaseImageFile(name) && !isBuildOverlay(name)));
};

/**
 * LAY-R8, LAY-Q6, LAY-D12: why --from-pool can't name the old pool (none when it can). The host file names the old pool
 * until the move drops it; then --from-pool alone names it.
 */
export const fromPoolStops = (config: Config, fromPool: string | undefined | null): string[] => {
  if (!usesWorkspaces(config)) return [NOT_SPLIT];
  if (fromPool === undefined || fromPool === null || fromPool === "") return ["--from-pool <pool> is needed: the pool your VMs are in (the host file's libvirt.pool before the move removed it)"];
  if (!LIBVIRT_NAME.test(fromPool)) return [`--from-pool ${fromPool}: not a pool name (letters, digits, _ . -, as the host file's libvirt.pool)`];
  if (fromPool === INSTANCE_POOL) return [`--from-pool ${INSTANCE_POOL} is the instance pool itself: give the pool your VMs are in now`];
  if (config.libvirtPool !== INSTANCE_POOL && config.libvirtPool !== fromPool) return [`the host file names the pool ${config.libvirtPool} (libvirt.pool), not --from-pool ${fromPool}: check --from-pool`];
  return [];
};

/**
 * WS-R10, review of the LAY-S5b tests (B1, B1'): a running VM's stop, with a command that works where the run is:
 * without --from-pool, nbs stop; with it, the VM's files may have moved (nbs stop reads its known_hosts in the pool the
 * host file names), so virsh; once the key is gone, nbs stop has no pool until install-host has run.
 */
export const runningVmStops = (config: Config, vmStates: Record<string, string | null | undefined>, fromPool?: string | null): string[] =>
  config.projects.flatMap(({ name: project }) => {
    const state = vmStates[project] ?? null;
    const vm = vmName(project);
    if (state === null || state === "shut off") return [];
    if (state === "unknown") return [`VM ${vm}'s state can't be read (virsh domstate ${vm}): check libvirt, then run again`];
    if (config.libvirtPool === INSTANCE_POOL && usesWorkspaces(config)) return [`VM ${vm} is ${state}: shut it down with sudo virsh shutdown ${vm} (nbs stop needs the pool, gone from the host file until the migration has run install-host), then run again`];
    if (fromPool) return [`VM ${vm} is ${state}: shut it down with sudo virsh shutdown ${vm} (nbs stop ${project} works only while its files are still in the pool ${fromPool}), then run again`];
    return [`VM ${vm} is ${state}: shut it down (nbs stop ${project}), then run again`];
  });

/** The pool's lock (PRN-R3): its live holder stops the run, and so does a lock that can't be read. */
export const poolLockStops = (pool: string, lock: Lock | undefined): string[] => {
  if (lock === null || lock === undefined) return [];
  if (lock === "unknown") return [`the pool ${pool}'s lock can't be read: check the pool (virsh pool-dumpxml ${pool}), then run again`];
  return [`the pool ${pool} is locked by ${lock.what} (pid ${lock.pid}, since ${lock.started}): wait for it to end, then run again`];
};

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const xmlEscape = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/'/g, "&apos;").replace(/"/g, "&quot;");
/** A character a path goes on with: one before the old folder's name means a longer folder's (/mnt/data/scald). */
const PATH_CHAR = /[A-Za-z0-9._/-]/;
/** Where an unquoted path ends (a kernel's text, a qemu:arg's -drive file=…,if=…). */
const PATH_END = /['"<>\s,;]/;

type Found = { start: number; end: number; path: string; sourceFile: boolean; odd: boolean };
/** A path's segments after a folder hold a ., .. or empty one (walkTo refuses the same): it may name anything. */
const oddBelow = (path: string, folder: string) => path.slice(folder.length + 1).split("/").some((part) => part === "" || part === "." || part === "..");

/**
 * Every path of the old folder a definition names, in order, however it is written (as is, or XML-escaped), and
 * whether it is a whole <source file=> value (the only one the move rewrites). Never a path under vms/, which may be
 * inside the old folder (LAY-D16).
 */
const scanDomainXml = (xml: string, from: string, to: string): Found[] => {
  const found: Found[] = [];
  for (const spelling of new Set([from, xmlEscape(from)])) {
    const prefix = `${spelling}/`;
    let at = xml.indexOf(prefix);
    while (at !== -1) {
      const before = xml[at - 1] ?? "";
      if (!PATH_CHAR.test(before)) {
        const quoted = before === "'" || before === '"';
        let end = at + prefix.length;
        while (end < xml.length && (quoted ? xml[end] !== before : !PATH_END.test(xml[end]))) end += 1;
        const path = `${from}/${xml.slice(at + prefix.length, end)}`;
        // Re-review of LAY-S5b, M1: under vms/ only as walkTo reads it (no ., .. or empty segment); else it stops.
        const odd = oddBelow(path, from);
        const underVms = path.startsWith(`${to}/`) && !odd;
        const sourceFile = spelling === from && quoted && /<source\b[^>]*\bfile=$/.test(xml.slice(Math.max(0, xml.lastIndexOf("<", at)), at - 1));
        if (!underVms) found.push({ start: at, end, path, sourceFile, odd });
      }
      at = xml.indexOf(prefix, at + 1);
    }
  }
  return found.sort((a, b) => a.start - b.start);
};

/** The volumes of the pool a definition uses (<source pool='…' volume='…'/>). */
const volumesOf = (xml: string, pool: string): string[] =>
  [...xml.matchAll(/<source\b[^>]*>/g)].flatMap(([tag]) => {
    const poolName = /\bpool=(['"])(.*?)\1/.exec(tag)?.[2];
    const volume = /\bvolume=(['"])(.*?)\1/.exec(tag)?.[2];
    return poolName === pool && volume !== undefined ? [volume] : [];
  });

const relocate = (xml: string, from: string, to: string, names: Set<string>, pool: string) => {
  const nameOf = (path: string) => path.slice(from.length + 1);
  const all = scanDomainXml(xml, from, to);
  const found = all.filter((item) => !item.odd);
  const moving = found.filter((item) => item.sourceFile && names.has(nameOf(item.path)));
  const others = found.filter((item) => !moving.includes(item));
  const volumes = volumesOf(xml, pool);
  let text = xml;
  for (const item of [...moving].reverse()) text = `${text.slice(0, item.start)}${to}/${nameOf(item.path)}${text.slice(item.end)}`;
  return {
    xml: text,
    // Anything of the old folder left as it was: another file, a dev, a dir, a kernel; a moving file named another way.
    foreign: [...others.map((item) => item.path), ...(volumes.length ? [`a volume of the pool ${pool}`] : [])],
    unrewritable: others.filter((item) => names.has(nameOf(item.path))).map((item) => item.path),
    movingVolumes: volumes.filter((volume) => names.has(volume)),
    odd: all.filter((item) => item.odd).map((item) => item.path),
    changed: moving.length > 0,
    moved: moving.map((item) => item.path),
    files: moving.map((item) => `${to}/${nameOf(item.path)}`),
  };
};

/**
 * WS-R10: a domain's definition with the files that move pointed at their new folder (only <source file=> of those
 * names); anything else it names in the old folder (another file, a dev, a dir, a kernel, a loader, a volume of the old
 * pool, a moving file written another way) is foreign.
 */
export const relocateDomainXml = (xml: string, from: string, to: string, names: Set<string>, pool: string) => {
  const { xml: text, foreign, changed } = relocate(xml, from, to, names, pool);
  return { xml: text, foreign, changed };
};

/** LAY-D12, LAY-D16: whether a definition still names the old folder (a path under vms/ never counts). */
export const domainUsesFolder = (xml: string, old: string, vms: string): boolean => scanDomainXml(xml, old, vms).length > 0;

/**
 * Re-review of LAY-S5b, S1: the paths restorecon -n -v would relabel ("Would relabel <path> from … to …", or
 * "Relabeled …" in older versions). libvirt's own types (virt_content_t, svirt_image_t) are customizable: restorecon
 * never lists them, so a moved file libvirt has labelled doesn't make every rerun relabel.
 */
export const parseRestoreconDryRun = (text: string): string[] =>
  text.split("\n").flatMap((line) => {
    const match = /^(?:Would relabel|Relabeled) (.+?) from \S+ to \S+\s*$/.exec(line.trim());
    return match ? [match[1]] : [];
  });

/** Every <source file=> value of a definition, unescaped (re-review of LAY-S5b, M2). */
export const sourceFilesOf = (xml: string): string[] =>
  [...xml.matchAll(/<source\b[^>]*>/g)].flatMap(([tag]) => {
    const file = /\bfile=(['"])(.*?)\1/.exec(tag)?.[2];
    return file === undefined ? [] : [file.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&apos;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&")];
  });

/** virsh vol-list's table: each volume's name, read against its path (a name may hold spaces). */
export const parseVolList = (text: string, folder: string): string[] => {
  const lines = text.split("\n");
  const rule = lines.findIndex((line) => /^-{3,}\s*$/.test(line.trim()));
  return lines.slice(rule + 1).flatMap((line) => {
    const at = line.lastIndexOf(` ${folder}/`);
    if (at === -1) return [];
    const name = line.slice(0, at).trim();
    return line.slice(at + 1).trim() === `${folder}/${name}` ? [name] : [];
  });
};

type Disk = { backing: string | null } | { error: string };
type Domain = { xml: string; managedSave: boolean; snapshots: number } | { error: string };
type Facts = {
  fromPool?: string;
  oldPool: { folder: string } | { missing: true } | { error: string };
  oldFolder: { kind: string; dev?: number };
  vms: { kind: string; owner?: string; group?: string; mode?: number; dev?: number };
  rootDev?: number;
  nbsPool?: { defined: boolean; folder?: string | null; error?: string };
  // relabel: the paths restorecon -R -n -v vms/ would change (re-review of LAY-S5b, S1).
  selinux?: { enforcing: boolean; vmsType: string | null; relabel?: string[] };
  // M2: each entry's device and inode ("dev:ino"), each domain's <source file=> stat'ed (a missing file left out).
  entryIds?: Record<string, string>;
  sourceIds?: Record<string, Array<{ path: string; id: string }>>;
  oldVolumes?: { names: string[] } | { inactive: true } | { error: string };
  oldEntries: string[];
  newEntries: string[];
  disks: Record<string, Disk>;
  domains: Record<string, Domain>;
  vmStates: Record<string, string | null>;
  poolLocks?: { old: Lock; nbs: Lock };
};

const environmentStops = (config: Config, facts: Facts, old: string, vms: string): string[] => {
  const pool = facts.fromPool as string;
  if (old === vms) return [`the pool ${pool}'s folder is vms/ already (${vms}): nothing of it to move`];
  if (old.startsWith(`${vms}/`)) return [`the pool ${pool}'s folder ${old} is inside ${vms}: move its files out by hand, then run again`];
  const stops: string[] = [];
  if (facts.oldFolder.kind === "unreadable") stops.push(`${old} (the pool ${pool}'s folder) can't be read as you: run it through sudo`);
  else if (facts.oldFolder.kind !== "dir") stops.push(`${old} (the pool ${pool}'s folder) is a link or not a folder: never followed`);
  const target = facts.vms;
  if (target.kind === "dir") {
    if (target.owner !== VMS_FOLDER.owner || target.group !== VMS_FOLDER.group || target.mode !== VMS_FOLDER.mode)
      stops.push(`${vms} exists as ${target.owner}:${target.group} ${octal(target.mode ?? 0)}, not ${VMS_FOLDER.owner}:${VMS_FOLDER.group} ${octal(VMS_FOLDER.mode)}: fix it, then run again`);
  } else if (target.kind !== "missing") stops.push(`${vms} is a link or not a folder: never followed`);
  if (facts.nbsPool?.error) stops.push(`the pool ${INSTANCE_POOL} can't be read: ${facts.nbsPool.error}`);
  else if (facts.nbsPool?.defined && facts.nbsPool.folder !== vms) stops.push(`the pool ${INSTANCE_POOL} exists at ${facts.nbsPool.folder}, not ${vms}: the VM files would land where it doesn't look; undefine it (virsh pool-undefine ${INSTANCE_POOL}) or move it by hand, then run again`);
  const targetDev = target.kind === "dir" ? target.dev : facts.rootDev;
  if (facts.oldFolder.kind === "dir" && targetDev !== undefined && facts.oldFolder.dev !== targetDev)
    stops.push(`${old} and ${vms} are on different filesystems: the VM files move only by a rename (LAY-D11): put the root on the pool's disk, or move them by hand, then run again`);
  return [...stops, ...poolLockStops(pool, facts.poolLocks?.old), ...poolLockStops(INSTANCE_POOL, facts.poolLocks?.nbs), ...runningVmStops(config, facts.vmStates, pool)];
};

/** A disk's backing file as an absolute path (a relative one is read from the disk's folder). */
const absoluteBacking = (disk: string, backing: string) => (backing.startsWith("/") ? backing : join(dirname(disk), backing));

/**
 * LAY-R8, WS-S5c: the plan of the move into vms/: vms/ made as install-host makes it; each file renamed into it (both
 * sides walked, LAY-R3); each VM disk's backing path rewritten (qemu-img rebase -u); each VM's definition pointed at its
 * files' new paths; the old pool and what isn't the factory's left. Resumable: what has moved is done.
 */
export const planVmFilesMove = (configIn: object, observed: Record<string, unknown>): Plan => {
  const config = configIn as Config;
  const facts = observed as unknown as Facts;
  const poolStops = fromPoolStops(config, facts.fromPool);
  if (poolStops.length) return stopped(poolStops);
  const pool = facts.fromPool as string;
  // Review of LAY-S5b (C-S2): the key gone and the old pool undefined, as the report advises: all of it moved before.
  if ("missing" in facts.oldPool && config.libvirtPool === INSTANCE_POOL) return { stops: [], actions: [], notes: [`the pool ${pool} is gone (undefined): nothing of it left to move`] };
  if ("missing" in facts.oldPool) return stopped([`the pool ${pool} doesn't exist (virsh pool-info ${pool}): check --from-pool`]);
  if ("error" in facts.oldPool) return stopped([`the pool ${pool} can't be read: ${facts.oldPool.error}`]);
  const old = facts.oldPool.folder;
  const vms = vmsFolder(config);
  const environment = environmentStops(config, facts, old, vms);
  if (environment.length) return stopped(environment);

  const ours = new Set(vmFilesToMove(config, [...facts.oldEntries, ...facts.newEntries]));
  const toMove = facts.oldEntries.filter((name) => ours.has(name)).sort();
  const stops: string[] = [];
  const notes: string[] = [];
  for (const name of toMove) if (facts.newEntries.includes(name)) stops.push(`both ${old}/${name} and ${vms}/${name} exist: keep the right one, move the other aside, then run again`);
  for (const name of facts.oldEntries.filter(isBuildOverlay)) stops.push(`${old}/${name} is a failed build's overlay: remove it first (node ops/prune.mjs --only base-images)`);

  // The disks: each of ours rebased when its backing moves; one that stays must not lose its backing.
  const rebases: Action[] = [];
  const isOurs = (path: string) => (dirname(path) === old || dirname(path) === vms) && ours.has(basename(path));
  for (const [disk, info] of Object.entries(facts.disks).sort(([a], [b]) => a.localeCompare(b))) {
    if ("error" in info) {
      if (isOurs(disk)) stops.push(`${disk} can't be read (qemu-img info): ${info.error}`);
      else notes.push(`${disk} can't be read (${info.error}): it stays; whether it uses a file that moves isn't known`);
      continue;
    }
    if (info.backing === null) continue;
    const backing = absoluteBacking(disk, info.backing);
    const backingMoves = dirname(backing) === old && ours.has(basename(backing));
    if (isOurs(disk)) {
      if (dirname(backing) === old && !backingMoves) stops.push(`${disk} is backed by ${backing}, which doesn't move: rebase it by hand, then run again`);
      // Review of LAY-S5b, R-S2: the disk opened through its walk from the root, never by its path alone.
      else if (backingMoves) rebases.push({ type: "rebaseDisk", disk: `${vms}/${basename(disk)}`, backing: `${vms}/${basename(backing)}`, format: "qcow2", walkFrom: config.root });
    } else if (dirname(disk) === old && backingMoves) {
      const project = basename(disk).match(VM_FILE)?.[1];
      stops.push(
        project
          ? `${disk} is the VM of ${project}, a project no longer in the config, backed by ${backing}, which moves: remove that VM first (node ops/prune.mjs lists it; virsh undefine ${vmName(project)}, then its files), then run again`
          : `${disk} stays and is backed by ${backing}, which moves: it would break; move it or rebase it by hand, then run again`,
      );
    }
  }

  // The definitions: each declared VM's pointed at its files' new paths; any other domain must not use a file that moves.
  const declared = new Set(config.projects.map((project) => vmName(project.name)));
  const defines: Action[] = [];
  for (const [name, domain] of Object.entries(facts.domains).sort(([a], [b]) => a.localeCompare(b))) {
    if ("error" in domain) {
      stops.push(`domain ${name}'s definition can't be read: ${domain.error}`);
      continue;
    }
    const result = relocate(domain.xml, old, vms, ours, pool);
    // Re-review of LAY-S5b, M1: a path of the old folder (or of vms/ inside it) with a ., .. or empty segment.
    for (const path of result.odd) stops.push(`domain ${name} names ${path}, a path with a ., .. or empty segment: change its definition by hand, then run again`);
    // Re-review of LAY-S5b, M2: a <source file=> that is a moving file (same device and inode) under another path.
    const ownPath = (path: string, entry: string) => path === `${old}/${entry}` || path === `${vms}/${entry}`;
    for (const { path, id } of facts.sourceIds?.[name] ?? []) {
      const entry = [...ours].find((candidate) => facts.entryIds?.[candidate] === id);
      if (entry !== undefined && !ownPath(path, entry)) {
        const where = facts.oldEntries.includes(entry) ? old : vms;
        stops.push(`domain ${name} names ${path}, the same file as ${where}/${entry}, which moves: change its definition by hand, then run again`);
      }
    }
    if (!declared.has(name)) {
      const uses = [...result.moved, ...result.unrewritable];
      if (uses.length) stops.push(`domain ${name} uses ${uses.join(", ")}, which ${uses.length === 1 ? "moves" : "move"}: it isn't a declared project's VM; change it by hand, then run again`);
      for (const volume of result.movingVolumes) stops.push(`domain ${name} uses the volume ${volume} of the pool ${pool}, which moves: it isn't a declared project's VM; change it by hand, then run again`);
      continue;
    }
    // Review of LAY-S5b (R-S3, C-S1): a moving file written another way (escaped, in a qemu:arg) isn't rewritten; a
    // declared VM whose disk moves must name it in vms/ once relocated (an alias of the old folder doesn't).
    const nonMoving = result.foreign.filter((path) => !result.unrewritable.includes(path));
    const disk = `${name}.qcow2`;
    const domainStops = [
      ...(result.unrewritable.length ? [`domain ${name} names ${result.unrewritable.join(", ")} where the move can't rewrite it (not a <source file=>): change its definition by hand, then run again`] : []),
      ...(nonMoving.length ? [`domain ${name} uses ${nonMoving.join(", ")}, which ${nonMoving.length === 1 ? "doesn't" : "don't"} move: change its definition by hand, then run again`] : []),
      ...(ours.has(disk) && !new RegExp(`<source\\b[^>]*\\bfile=(['"])${escape(`${vms}/${disk}`)}\\1`).test(result.xml)
        ? [`domain ${name} doesn't name ${vms}/${disk} once moved (its disk is written another way, or elsewhere): change its definition by hand, then run again`]
        : []),
    ];
    if (domainStops.length) {
      stops.push(...domainStops);
      continue;
    }
    if (!result.changed) continue;
    if (domain.managedSave) stops.push(`domain ${name} has a managed save image: start it once and shut it down (or virsh managedsave-remove ${name}), then run again`);
    else if (domain.snapshots > 0) stops.push(`domain ${name} has ${domain.snapshots} snapshot${domain.snapshots === 1 ? "" : "s"}: their definitions name the old paths; remove them first (virsh snapshot-list ${name}), then run again`);
    else defines.push({ type: "defineDomain", name, xml: result.xml, files: result.files });
  }
  if (stops.length) return stopped(stops);

  const moves = toMove.map((name) => ({ type: "moveVmFile", from: `${old}/${name}`, to: `${vms}/${name}`, walkFrom: config.root, sourceWalkFrom: "/" }));
  const enforcing = facts.selinux?.enforcing === true;
  const labelled = facts.vms.kind === "dir" && facts.selinux?.vmsType === IMAGE_LABEL;
  // Review of LAY-S5b, R-S4: libvirt's list of the old pool's volumes refreshed after the renames (the drop step reads
  // it as the user, the folder being root's), and on a rerun that finds it stale.
  const volumes = facts.oldVolumes && "names" in facts.oldVolumes ? facts.oldVolumes.names : null;
  const refresh = volumes && (moves.length || volumes.some((name) => ours.has(name) && !facts.oldEntries.includes(name))) ? [{ type: "refreshPool", pool }] : [];
  const changes = [...moves, ...rebases, ...defines, ...refresh];
  const label = enforcing && labelled && (changes.length || (facts.selinux?.relabel ?? []).length) ? [{ type: "labelTree", path: vms, walkFrom: config.root }] : [];
  if (enforcing && !labelled) notes.push(`install-host labels ${vms} (SELinux): migrate-layout runs it after this step`);
  // The pool's lock is the factory's; the root's own folder (LAY-D16) is never the user's to remove.
  const holdsVms = (name: string) => `${old}/${name}` === vms || vms.startsWith(`${old}/${name}/`);
  const left = facts.oldEntries.filter((name) => !ours.has(name) && name !== POOL_LOCK && !holdsVms(name)).sort();
  notes.push(`the pool ${pool} is left defined, its folder ${old} with what isn't the factory's (${left.join(", ") || "nothing"}): remove them yourself once nothing uses them (virsh pool-undefine ${pool})`);
  return {
    stops: [],
    actions: [...(facts.vms.kind === "missing" ? [{ type: "createDir", path: vms, kind: "dir", ...VMS_FOLDER, walkFrom: config.root }] : []), ...changes, ...label],
    notes,
  };
};

// ---- LAY-Q6 (by: user), LAY-D12 (by: agent, the director): libvirt.pool dropped from the host file ----

/** The braces a line opens minus those it closes, strings left out. */
const depthChange = (line: string) => {
  let change = 0;
  let inString = false;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (inString) {
      if (char === "\\") i += 1;
      else if (char === '"') inString = false;
    } else if (char === '"') inString = true;
    else if (char === "{" || char === "[") change += 1;
    else if (char === "}" || char === "]") change -= 1;
  }
  return change;
};

/**
 * LAY-D12: the host file's text without libvirt.pool: only the key's line (and the comma it leaves on the line above)
 * removed, every other byte kept. {absent} when the key isn't there; {other} when it names another pool; {error} when
 * the line edit can't isolate it (edit it by hand).
 */
// The result is read field by field by its callers (and tests): one record type, the fields its case sets.
export const dropPoolKey = (text: string, pool: string): Record<string, any> => {
  let parsed: { libvirt?: { pool?: unknown } };
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    return { error: `the host file isn't valid JSON (${(error as Error).message}): remove libvirt.pool by hand` };
  }
  if (parsed?.libvirt?.pool === undefined) return { absent: true };
  if (parsed.libvirt.pool !== pool) return { other: String(parsed.libvirt.pool) };
  const byHand = { error: "libvirt.pool isn't on a line of its own: remove it by hand" };
  const lines = text.split("\n");
  // The libvirt object at the top level (depth 1), opened on its own line.
  let depth = 0;
  let open = -1;
  for (let i = 0; i < lines.length && open === -1; i += 1) {
    if (depth === 1 && /^\s*"libvirt"\s*:\s*\{\s*$/.test(lines[i])) open = i;
    depth += depthChange(lines[i]);
  }
  if (open === -1) return byHand;
  const keyLine = new RegExp(`^\\s*"pool"\\s*:\\s*"${escape(pool)}"\\s*(,?)\\s*$`);
  let inner = 1;
  let at = -1;
  for (let i = open + 1; i < lines.length && inner > 0; i += 1) {
    if (inner === 1 && keyLine.test(lines[i])) at = i;
    inner += depthChange(lines[i]);
  }
  if (at === -1) return byHand;
  const trailingComma = keyLine.exec(lines[at])?.[1] === ",";
  const kept = [...lines.slice(0, at), ...lines.slice(at + 1)];
  if (!trailingComma && at - 1 > open) kept[at - 1] = kept[at - 1].replace(/,(\s*)$/, "$1");
  const result = kept.join("\n");
  try {
    const check = JSON.parse(result);
    const expected = { ...parsed, libvirt: Object.fromEntries(Object.entries(parsed.libvirt).filter(([key]) => key !== "pool")) };
    if (JSON.stringify(check) !== JSON.stringify(expected)) return byHand;
  } catch {
    return byHand;
  }
  return { text: result };
};

type DropFacts = {
  fromPool?: string;
  hostFile: { path: string; text: string; mode: number } | { path: string; error: string };
  backup: { exists: boolean; same?: boolean };
  remaining: { files: string[]; domains: string[] } | { error: string };
};

/**
 * LAY-D12: the host file's edit, once every VM file has moved and no definition uses the old folder: written whole, the
 * old file kept beside it as <file>.before-lay-s5b. The key gone already: nothing.
 */
export const planDropPoolKey = (configIn: object, observed: Record<string, unknown>, { dryRun = false }: { dryRun?: boolean } = {}): Plan => {
  const config = configIn as Config;
  const facts = observed as unknown as DropFacts;
  // The key's own value is read from the file below (its message names it), not from the parsed config.
  const poolStops = fromPoolStops({ ...config, libvirtPool: INSTANCE_POOL }, facts.fromPool);
  if (poolStops.length) return stopped(poolStops);
  const pool = facts.fromPool as string;
  const file = facts.hostFile;
  if ("error" in file) return stopped([`${file.path} can't be read: ${file.error}`]);
  const dropped = dropPoolKey(file.text, pool);
  if ("absent" in dropped) return { stops: [], actions: [], notes: [`libvirt.pool is gone from ${hostFileName(config)} already`] };
  if ("other" in dropped) return stopped([`the host file names the pool ${dropped.other}, not --from-pool ${pool}: check --from-pool`]);
  if ("error" in dropped) return stopped([`${file.path}: ${dropped.error}`]);
  const remaining = facts.remaining;
  if ("error" in remaining) return stopped([`whether the VM files have all moved can't be read: ${remaining.error}`]);
  // Review of LAY-S5b (C): migrate-layout's dry run runs this step before move-vm-files has moved anything: a note.
  const inUse = [...remaining.files, ...remaining.domains.map((name) => `domain ${name}`)];
  const dryNote = dryRun && inUse.length ? [`dry run: ${inUse.join(" and ")} still use${inUse.length === 1 ? "s" : ""} the pool ${pool}: libvirt.pool is removed once move-vm-files, the step before this one, has moved them`] : [];
  const stops = [
    ...(dryRun ? [] : remaining.files.length ? [`the VM files haven't all moved (${remaining.files.join(", ")}): run move-vm-files first; libvirt.pool stays until they have`] : []),
    ...(dryRun ? [] : remaining.domains.map((name) => `domain ${name} still uses the pool ${pool}'s folder: run move-vm-files first`)),
    ...(facts.backup.exists && !facts.backup.same ? [`${file.path}.before-lay-s5b exists with other content: move it aside, then run again`] : []),
  ];
  if (stops.length) return stopped(stops);
  return { stops: [], actions: [{ type: "replaceHostFile", path: file.path, text: dropped.text, mode: file.mode, backup: `${file.path}.before-lay-s5b`, before: file.text }], notes: dryNote };
};
