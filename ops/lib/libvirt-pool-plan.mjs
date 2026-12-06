// Pure core of the libvirt pool step (spec docs/specs/HOST-host-install.md, HOST-R14, HOST-D8): from the pool's name
// and what was observed, the plan that defines, starts and autostarts a missing pool. Run by install-host for the
// config's pool and by ops/libvirt-pool.mjs alone.
import { parseArgs } from "node:util";
import { emptyPlan } from "./plan.mjs";

/** HOST-D8: libvirt's images folder (labelled for VM disks on SELinux hosts), one folder of its own per pool. */
const IMAGES_DIR = "/var/lib/libvirt/images";
const POOL_NAME = /^[a-z0-9][a-z0-9-]*$/i;
const FOLDER = { owner: "root", group: "libvirt", mode: 0o2775 };

/** HOST-D8: the folder of a pool this step defines. */
export const poolFolder = (name) => `${IMAGES_DIR}/nbs-${name}`;

/** HOST-R14: `virsh pool-info`'s state and autostart. */
export const parsePoolInfo = (text) => ({
  exists: true,
  active: /^State:\s+running\s*$/m.test(text),
  autostart: /^Autostart:\s+yes\s*$/m.test(text),
});

/** HOST-R14: ops/libvirt-pool.mjs's command line. */
export const parsePoolArgs = (argv) => {
  try {
    const { values } = parseArgs({ args: argv, options: { host: { type: "string" }, pool: { type: "string" }, "dry-run": { type: "boolean", default: false } }, strict: true, allowPositionals: false });
    if (values.pool !== undefined && !POOL_NAME.test(values.pool)) return { ok: false, error: `--pool ${values.pool}: a pool name is letters, digits and dashes` };
    return { ok: true, host: values.host, pool: values.pool, dryRun: values["dry-run"] };
  } catch (error) {
    return { ok: false, error: error.message };
  }
};

const octal = (mode) => mode.toString(8);

// A folder already there is used only when it is exactly the one this step would make (never through a link).
const folderStops = (path, folder) => {
  if (folder.error) return [`${path} can't be read: ${folder.error}`];
  if (!folder.exists) return [];
  if (folder.isSymlink || !folder.isDir) return [`${path} exists and is not a folder (a link?): remove it, or define the pool by hand`];
  if (folder.owner !== FOLDER.owner || folder.group !== FOLDER.group || folder.mode !== FOLDER.mode)
    return [`${path} exists as ${folder.owner}:${folder.group} ${octal(folder.mode)}, not ${FOLDER.owner}:${FOLDER.group} ${octal(FOLDER.mode)}: fix it or remove it, then run again`];
  return [];
};

/**
 * HOST-R14: the plan for one pool.
 * @param {string} name
 * @param {{virsh: boolean, libvirtGroup: boolean, pool: null|{exists: boolean, active?: boolean, autostart?: boolean}|{error: string},
 *   folder: {exists: boolean, isDir?: boolean, isSymlink?: boolean, owner?: string, group?: string, mode?: number}}} facts
 *   pool: null when virsh is missing; folder: poolFolder(name) as observed
 */
export const planLibvirtPool = (name, facts) => {
  if (!POOL_NAME.test(name)) return { ...emptyPlan(), stops: [`libvirt pool name ${JSON.stringify(name)}: a pool name is letters, digits and dashes`] };
  if (!facts.virsh) return { ...emptyPlan(), notes: [`libvirt pool ${name}: libvirt is not installed yet: run install-host again once it is, to define the pool`] };
  if (facts.pool?.error) return { ...emptyPlan(), stops: [`libvirt pool ${name} can't be read: ${facts.pool.error}`] };
  const start = (pool) => [...(pool.active ? [] : [{ type: "startPool", name }]), ...(pool.autostart ? [] : [{ type: "autostartPool", name }])];
  if (facts.pool.exists) return { ...emptyPlan(), actions: start(facts.pool) };
  if (!facts.libvirtGroup) return { ...emptyPlan(), stops: [`group libvirt doesn't exist: is libvirt installed? (the pool's folder is root:libvirt ${octal(FOLDER.mode)}, HOST-D8)`] };
  const path = poolFolder(name);
  const stops = folderStops(path, facts.folder);
  if (stops.length) return { ...emptyPlan(), stops };
  return {
    ...emptyPlan(),
    actions: [
      ...(facts.folder.exists ? [] : [{ type: "createDir", path, kind: "dir", ...FOLDER }]),
      { type: "definePool", name, target: path },
      ...start({ active: false, autostart: false }),
    ],
  };
};
