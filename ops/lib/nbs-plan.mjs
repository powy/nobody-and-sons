// Pure core of ops/nbs.mjs, the user's commands (spec docs/specs/CMD-user-commands.md, ADR-0011):
// the command line, and the steps each command composes.
import { parseArgs } from "node:util";

export const USAGE = [
  "Usage: node ops/nbs.mjs <command> [--host <name>] [--dry-run]",
  "  factory init|update      set up or update the factory on this machine (install-host, vm-firewall, base image)",
  "",
  "Each command runs the scripts in ops/ in order, printing each one; run it again after fixing a stop.",
  "Steps that need root run through sudo. --dry-run runs every step's own --dry-run, as you, and changes nothing.",
  'To type nbs: alias nbs="node <this checkout>/ops/nbs.mjs" in your shell\'s rc file.',
].join("\n");

const ACTIONS = { factory: ["init", "update"] };

/**
 * CMD-R1: the command line, parsed (pure).
 * @param {string[]} args process.argv without node and the script
 * @returns {{ok: true, help: true} | {ok: true, help: false, command: string, action: string, host?: string, dryRun: boolean}
 *   | {ok: false, error: string}}
 */
export const parseCommandLine = (args) => {
  let parsed;
  try {
    parsed = parseArgs({ args, allowPositionals: true, options: { host: { type: "string" }, "dry-run": { type: "boolean" }, help: { type: "boolean", short: "h" } } });
  } catch (error) {
    return { ok: false, error: error.message };
  }
  const { values, positionals } = parsed;
  if (values.help) return { ok: true, help: true };
  const [command, action, ...rest] = positionals;
  if (!command) return { ok: false, error: "a command is expected" };
  if (!ACTIONS[command]) return { ok: false, error: `unknown command: ${command}` };
  if (!ACTIONS[command].includes(action)) return { ok: false, error: `nbs ${command} expects ${ACTIONS[command].join(" or ")}` };
  if (rest.length) return { ok: false, error: `unexpected argument: ${rest[0]}` };
  return { ok: true, help: false, command, action, host: values.host, dryRun: Boolean(values["dry-run"]) };
};

/** CMD-R3: why nbs refuses to run as this user id, or null. */
export const rootRefusal = (uid) =>
  uid === 0 ? "nbs runs as you, not as root: run it without sudo (it runs the steps that need root through sudo itself)." : null;

/**
 * CMD-R5, CMD-D3: the steps of nbs factory init and update, the same sequence. build-base-image is decided just before
 * it runs (baseImageDecision), once the steps before it have installed libvirt.
 */
export const factorySteps = () => [{ step: "install-host" }, { step: "vm-firewall" }, { step: "build-base-image" }];

/**
 * CMD-R5: whether build-base-image runs, from the pool as observed just before it (pure). It always builds a new image,
 * so it never runs on a guess: an unreadable pool stops a real run; a dry run still shows the script's own plan.
 * @param {boolean|null} noBaseImage true when the pool holds no published base image, null when the pool can't be read
 * @param {boolean} dryRun
 * @param {string} [poolError] why the pool can't be read
 * @returns {{run: true} | {run: false, skip: string} | {run: false, stop: string}}
 */
export const baseImageDecision = (noBaseImage, dryRun, poolError) => {
  if (noBaseImage === true) return { run: true };
  if (noBaseImage === false) return { run: false, skip: "a base image is already published (to build a new one: node ops/build-base-image.mjs)" };
  if (dryRun) return { run: true };
  return { run: false, stop: `the libvirt pool could not be read (${poolError ?? "unknown error"}), so it is unknown whether a base image exists, and none is built on a guess. Check that you are in group libvirt (log in again after install-host added you) and that the pool exists and is active (virsh pool-list --all)` };
};

// CMD-S2 stubs.
export const parseGithubAddress = () => undefined;
export const projectFor = () => ({ ok: false });
export const configSnippet = () => "";
export const projectSteps = () => [];
