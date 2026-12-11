// Pure core of the libvirt pool step (spec docs/specs/HOST-host-install.md, HOST-R14, HOST-D8): from the pool's name
// and what was observed, the plan that defines, starts and autostarts a missing pool. Run by install-host for the
// config's pool and by ops/libvirt-pool.mjs alone.
import { parseArgs } from "node:util";
import { usesWorkspaces } from "./layout.mjs";
import { emptyPlan } from "./plan.mjs";

type Action = Record<string, unknown>;
type Plan = { stops: string[]; actions: Action[]; notes: string[] };
type PoolArgs = { ok: true; host: string | undefined; pool: string | undefined; dryRun: boolean; help: boolean } | { ok: false; error: string };
/** A pool as observed: {exists: false}, its state when it exists (targetError: its folder unread), or {error}. */
type Pool = { exists?: boolean; state?: string | null; persistent?: boolean; autostart?: boolean; target?: string | null; targetError?: string; error?: string };
/** The pool's folder as observed, or {error}. */
type Folder = { exists?: boolean; isDir?: boolean; isSymlink?: boolean; owner?: string; group?: string; mode?: number; error?: string };
/**
 * virsh: libvirt is installed (virsh and its daemon); pool: null without libvirt; root false in a dry run: libvirt's
 * state out of reach is a note, not a stop; folder: poolFolder(name) as observed.
 */
type PoolFacts = { virsh: boolean; root?: boolean; dryRun?: boolean; libvirtGroup: boolean; pool: Pool | null; folder: Folder };

/** HOST-D8: libvirt's images folder (labelled for VM disks on SELinux hosts), one folder of its own per pool. */
const IMAGES_DIR = "/var/lib/libvirt/images";
const POOL_NAME = /^[a-z0-9][a-z0-9-]*$/i;
const FOLDER = { owner: "root", group: "libvirt", mode: 0o2775 };

/** HOST-D8: the folder of a pool this step defines. */
export const poolFolder = (name: string) => `${IMAGES_DIR}/nbs-${name}`;

const field = (text: string, name: string) => text.match(new RegExp(`^${name}:\\s+(\\S+)\\s*$`, "m"))?.[1] ?? null;

/** HOST-R14: `virsh pool-info`'s state, persistence and autostart (`state`: running, inactive, or another one libvirt has). */
export const parsePoolInfo = (text: string) => ({
  exists: true,
  state: field(text, "State"),
  persistent: field(text, "Persistent") === "yes",
  autostart: field(text, "Autostart") === "yes",
});

/**
 * HOST-R14: a failed `virsh pool-info`, from its error output: missing only on libvirt's not-found error (virsh says
 * "failed to get pool" for every failure, the cause on the next line: access denied, no storage driver...).
 */
export const poolInfoError = (stderr: string) =>
  /storage pool not found|no storage pool with matching name/i.test(stderr)
    ? { exists: false }
    : { error: String(stderr).trim().split("\n").filter(Boolean).at(-1)?.slice(0, 300) || "virsh pool-info failed" };

/** HOST-R14: ops/libvirt-pool.mjs's command line. */
export const parsePoolArgs = (argv: string[]): PoolArgs => {
  try {
    const { values } = parseArgs({ args: argv, options: { host: { type: "string" }, pool: { type: "string" }, "dry-run": { type: "boolean", default: false }, help: { type: "boolean", short: "h", default: false } }, strict: true, allowPositionals: false });
    if (values.pool !== undefined && !POOL_NAME.test(values.pool)) return { ok: false, error: `--pool ${values.pool}: a pool name is letters, digits and dashes` };
    return { ok: true, host: values.host, pool: values.pool, dryRun: values["dry-run"], help: values.help };
  } catch (error) {
    return { ok: false, error: (error as Error).message };
  }
};

const octal = (mode: number) => mode.toString(8);

// A folder already there is used only when it is exactly the one this step would make (never through a link).
const folderStops = (path: string, folder: Folder): string[] => {
  if (folder.error) return [`${path} can't be read: ${folder.error}`];
  if (!folder.exists) return [];
  if (folder.isSymlink || !folder.isDir) return [`${path} exists and is not a folder (a link?): remove it, or define the pool by hand`];
  if (folder.owner !== FOLDER.owner || folder.group !== FOLDER.group || folder.mode !== FOLDER.mode)
    return [`${path} exists as ${folder.owner}:${folder.group} ${octal(folder.mode as number /* an existing folder is observed with its mode */)}, not ${FOLDER.owner}:${FOLDER.group} ${octal(FOLDER.mode)}: fix it or remove it, then run again`];
  return [];
};

/** HOST-R14: the plan for one pool. */
export const planLibvirtPool = (name: string, facts: PoolFacts, path = poolFolder(name)): Plan => {
  if (!POOL_NAME.test(name)) return { ...emptyPlan(), stops: [`libvirt pool name ${JSON.stringify(name)}: a pool name is letters, digits and dashes`] };
  if (!facts.virsh) return { ...emptyPlan(), notes: [`libvirt pool ${name}: libvirt is not installed yet: run install-host again once it is, to define the pool`] };
  if (facts.pool?.error) {
    const why = `libvirt pool ${name} can't be read: ${facts.pool.error}`;
    return facts.root === false && facts.dryRun ? { ...emptyPlan(), notes: [`${why} (run with sudo to see it)`] } : { ...emptyPlan(), stops: [why] };
  }
  // virsh there: the pool was observed (null only without libvirt).
  const pool = facts.pool!;
  if (pool.exists) return planExistingPool(name, pool, path);
  if (!facts.libvirtGroup) return { ...emptyPlan(), stops: [`group libvirt doesn't exist: is libvirt installed? (the pool's folder is root:libvirt ${octal(FOLDER.mode)}, HOST-D8)`] };
  const stops = folderStops(path, facts.folder);
  if (stops.length) return { ...emptyPlan(), stops };
  return {
    ...emptyPlan(),
    actions: [
      ...(facts.folder.exists ? [] : [{ type: "createDir", path, kind: "dir", ...FOLDER }]),
      { type: "definePool", name, target: path },
      { type: "startPool", name },
      { type: "autostartPool", name },
    ],
  };
};

// HOST-R14: an existing pool is never redefined: started, set to start at boot; one in another state, or transient,
// stops (pool-start or pool-autostart would fail on every run); one at another folder is named (HOST-D8).
const planExistingPool = (name: string, pool: Pool, path: string): Plan => {
  if (!["running", "inactive"].includes(pool.state ?? "")) return { ...emptyPlan(), stops: [`libvirt pool ${name} is ${pool.state ?? "in an unknown state"}: see \`virsh pool-info ${name}\`, then run again`] };
  if (!pool.persistent) return { ...emptyPlan(), stops: [`libvirt pool ${name} is transient (gone at the next restart): define it persistently by hand, or remove it so this step defines it`] };
  const elsewhere = pool.targetError
    ? [`libvirt pool ${name}: its folder can't be read (${pool.targetError}): check \`virsh pool-dumpxml ${name}\`; you must be able to write there`]
    : pool.target && pool.target !== path
      ? [`libvirt pool ${name} already exists at ${pool.target}, not ${path} (HOST-D8): kept as it is; you must be able to write there, or set another pool name in the host file`]
      : [];
  return {
    ...emptyPlan(),
    actions: [...(pool.state === "running" ? [] : [{ type: "startPool", name }]), ...(pool.autostart ? [] : [{ type: "autostartPool", name }])],
    notes: elsewhere,
  };
};

/**
 * WS-D13 (S4 review): with the split layout, the pool is the instance's, made by install-host in vms/ after checking
 * the instance folder; run alone this step would put it in libvirt's folder. The refusal, or null.
 */
export const poolScriptRefusal = (config: { root: string; layout?: string; libvirtPool?: string }) =>
  usesWorkspaces(config) ? "with the split layout, the pool is the instance's: run sudo node ops/install-host.mjs, which makes it in vms/ (a pool the host names is never made)" : null;
