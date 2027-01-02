// Pure core of ops/nbs.mjs, the user's commands (spec docs/specs/CMD-user-commands.md, ADR-0011):
// the command line, and the steps each command composes.
import { parseArgs } from "node:util";
import { GITHUB_OWNER_PATTERN, GITHUB_REPO_PATTERN, PROJECT_NAME, PROJECT_NAME_RULE } from "./config.mjs";
import { COMMAND_MODULES } from "./commands/index.ts";
import { parsePort } from "./commands/ui.ts";
import { parseDeviceName } from "./ui-pairing.ts";

export const USAGE = [
  "Usage: node ops/nbs.mjs <command> [--host <name>] [--dry-run]",
  ...COMMAND_MODULES.flatMap((commandModule) => commandModule.usage),
  "",
  "Each command runs the scripts in ops/ in order, printing each one; run it again after fixing a stop.",
  "Steps that need root run through sudo. --dry-run runs every step's own --dry-run, as you, and changes nothing.",
  'To type nbs: alias nbs="node <this checkout>/ops/nbs.mjs" in your shell\'s rc file.',
].join("\n");

// What each command takes, and the options it owns: declared in its module (ops/lib/commands/).
const COMMANDS = Object.fromEntries(COMMAND_MODULES.map((commandModule) => [commandModule.name, commandModule.spec]));
const OPTIONS = Object.assign({}, ...COMMAND_MODULES.map((commandModule) => commandModule.options));
const checksOf = (stage) => COMMAND_MODULES.flatMap((commandModule) => commandModule.checks?.[stage] ?? []);
// The first refusal of a stage's checks, or null.
const firstRefusal = (stage, context) => checksOf(stage).reduce((refusal, check) => refusal ?? check(context), null);

// REV-S5: the old names that still work, each as the command it became, for one release (PRV-R9: the timer itself is
// nbs-review since PRV-S4); the old name says so in one line (oldNameNote) and runs the same.
const OLD_NAMES = { meeting: "review" };

/** REV-S5: the one line the old name prints before its run, or null for every other command line. */
export const oldNameNote = (commandLine) =>
  commandLine?.oldName ? `nbs ${commandLine.oldName} is now nbs ${OLD_NAMES[commandLine.oldName]}: it runs the same` : null;

/**
 * CMD-R1: the command line, parsed (pure).
 * @param {string[]} args process.argv without node and the script
 * @returns {{ok: true, help: true} | {ok: true, help: false, command: string, action?: string, target?: string, port?: number, host?: string, dryRun: boolean}
 *   | {ok: false, error: string}}
 */
export const parseCommandLine = (args) => {
  let parsed;
  try {
    parsed = parseArgs({ args, allowPositionals: true, options: { host: { type: "string" }, "dry-run": { type: "boolean" }, help: { type: "boolean", short: "h" }, ...OPTIONS } });
  } catch (error) {
    // FLW-R7: `nbs correct shop -a` reads -a as an option: say what a task id is too.
    const taskIdHint = args[0] === "correct" && error.code === "ERR_PARSE_ARGS_UNKNOWN_OPTION" ? " (a task id never starts with a dash)" : "";
    return { ok: false, error: `${error.message}${taskIdHint}` };
  }
  const { values, positionals } = parsed;
  if (values.help) return { ok: true, help: true };
  const [typed, ...afterCommand] = positionals;
  if (!typed) return { ok: false, error: "a command is expected" };
  const oldName = Object.hasOwn(OLD_NAMES, typed) ? typed : undefined;
  const command = oldName ? OLD_NAMES[typed] : typed;
  // REV-S5 review: a refusal under the old name keeps it, so the note comes first there too.
  const refuse = (error) => (oldName ? { ok: false, error, oldName } : { ok: false, error });
  const spec = Object.hasOwn(COMMANDS, command) ? COMMANDS[command] : null;
  if (!spec) return refuse(`unknown command: ${command}`);
  // RMT-R5: nbs ui runs with an action or without.
  const takesAction = Boolean(spec.actions) && (!spec.actionOptional || spec.actions.includes(afterCommand[0]));
  const [action, ...rest] = takesAction ? afterCommand : [undefined, ...afterCommand];
  if (takesAction && !spec.actions.includes(action)) return refuse(`nbs ${command} expects ${spec.actions.join(" or ")}`);
  // RMT-R6: nbs ui unpair's name.
  const takesTarget = Boolean(spec.target) && (!spec.targetAction || spec.targetAction === action);
  const [target, ...afterTarget] = takesTarget ? rest : [undefined, ...rest];
  const syncing = Boolean(values.sync);
  // PRM-D15: nbs pr takes one branch or a batch of them; REV-R6: nbs director approve-spec takes one.
  const takesBranch = Boolean(spec.branch) && !syncing && (!spec.branchAction || spec.branchAction === action);
  const [branch, ...afterBranch] = takesBranch ? afterTarget : [undefined, ...afterTarget];
  // CUT-R11: nbs director send's folder.
  const takesFolder = Boolean(spec.folderAction) && spec.folderAction === action;
  const [folder, ...afterFolder] = takesFolder ? afterBranch : [undefined, ...afterBranch];
  // DIR-R16: nbs director prove-builders' number, as typed: its module checks it.
  const takesBuilders = Boolean(spec.buildersAction) && spec.buildersAction === action;
  const [builders, ...afterBuilders] = takesBuilders ? afterFolder : [undefined, ...afterFolder];
  // FLW-R7: nbs correct's task id, after the project.
  const [taskId, ...afterTaskId] = spec.taskId ? afterBuilders : [undefined, ...afterBuilders];
  const extra = spec.branches && !syncing ? [] : afterTaskId;
  const named = [command, action].filter(Boolean).join(" ");
  const context = { command, action, named, values, target, branch, folder, builders, taskId, extra, syncing };
  const onlyNew = Boolean(values.new);
  const noCopy = Boolean(values["no-copy"]);
  const optionRefusal = firstRefusal("options", context);
  if (optionRefusal) return refuse(optionRefusal);
  // A command without anyTarget has it undefined, like its action: both checks are needed.
  const anyTarget = Boolean(spec.anyTarget) && spec.anyTarget === action;
  if (takesTarget && !target && !onlyNew && !anyTarget) return refuse(`nbs ${named} expects ${spec.target}`);
  const argumentRefusal = firstRefusal("arguments", context);
  if (argumentRefusal) return refuse(argumentRefusal);
  if (extra.length) return refuse(`unexpected argument: ${extra[0]}`);
  const laterRefusal = firstRefusal("afterArguments", context) ?? firstRefusal("last", context);
  if (laterRefusal) return refuse(laterRefusal);
  const port = spec.port ? parsePort(values.port) : null;
  return {
    ok: true,
    help: false,
    command,
    ...(oldName ? { oldName } : {}),
    ...(action ? { action } : {}),
    ...(target ? { target } : {}),
    ...(branch ? { branch } : {}),
    ...(folder ? { folder } : {}),
    ...(takesBuilders ? { builders: Number(builders) } : {}),
    ...(spec.branches && branch ? { branches: [branch, ...afterBranch] } : {}),
    ...(spec.sync ? { sync: syncing } : {}),
    ...(values.check ? { check: true, ...(values.json ? { json: true } : {}) } : {}),
    ...(values.ready ? { ready: true } : {}),
    ...(values.prepare ? { prepare: true } : {}),
    ...(spec.taskId ? { taskId, file: values.file ?? null } : {}),
    ...(spec.onlyNew ? { onlyNew } : {}),
    ...(spec.noCopy ? { noCopy } : {}),
    ...(port ? { port } : {}),
    ...(spec.port ? { foreground: Boolean(values.foreground) } : {}),
    ...(command === "ui" && action === "pair" ? { actions: Boolean(values.actions), deviceName: values.name === undefined ? null : parseDeviceName(values.name) } : {}),
    ...(command === "ui" && action === "serve" ? { off: Boolean(values.off) } : {}),
    ...(command === "report" ? { since: values.since ?? null, json: Boolean(values.json) } : {}),
    host: values.host,
    dryRun: Boolean(values["dry-run"]),
    ...(spec.schedule ? { stopAt: values.at ?? null, cancel: Boolean(values.cancel) } : {}),
  };
};

/** CMD-R3: why nbs refuses to run as this user id, or null. */
export const rootRefusal = (uid) =>
  uid === 0 ? "nbs runs as you, not as root: run it without sudo (it runs the steps that need root through sudo itself)." : null;

/**
 * CMD-R5, CMD-D3, PRN-R12: the steps of nbs factory init and update, the same sequence, ending with the user's own units. build-base-image is decided just before
 * it runs (baseImageDecision), once the steps before it have installed libvirt.
 */
export const factorySteps = () => [{ step: "install-host" }, { step: "vm-firewall" }, { step: "build-base-image" }, { step: "prune-timer" }, { step: "review-timer" }, { step: "sync-main-timer" }, { step: "ui-service" }];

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

/**
 * PRM-D18: whether project init|update goes on to create-vm, from the mailbox's main as the user read it (pure):
 * factory holds no GitHub credential (ADR-0015), so main comes in only through nbs pr <project> --sync; a VM would
 * otherwise clone an empty repo. Never a guess: an unreadable mailbox stops a real run; a dry run goes on.
 * @param {string} project
 * @param {{workspaces: boolean, hasMain: boolean|null, dryRun: boolean}} facts hasMain null: the mailbox can't be read
 * @returns {{run: true} | {run: false, stop: string}}
 */
export const mainDecision = (project, { workspaces, hasMain, dryRun }) => {
  if (hasMain === true || dryRun) return { run: true };
  if (hasMain === null)
    return { run: false, stop: `the factory's repo of ${project} can't be read (or its packed-refs is over 16 MiB), so it is unknown whether main is in it: log in again if install-host has just added you to group factory, then run this again` };
  if (!workspaces)
    return { run: false, stop: `the factory's repo of ${project} has no main, and only nbs pr brings it in, which needs the split layout (ADR-0015): move this host to the split layout first (LAY-S5), then run this again` };
  return { run: false, stop: `the mailbox of ${project} has no main yet (ADR-0015: it comes in through you): clone the project at its checkout if not done, run nbs pr ${project} --sync, then run this again` };
};

// CMD-R6: GitHub's names, as the config reads them. The repo part is lazy so that a trailing .git is left out.
const OWNER = GITHUB_OWNER_PATTERN;
const REPO = `${GITHUB_REPO_PATTERN}?`;
const ADDRESS_FORMS = [
  new RegExp(`^(${OWNER})/(${REPO})(?:\\.git)?$`),
  new RegExp(`^https://github\\.com/(${OWNER})/(${REPO})(?:\\.git)?/?$`),
  new RegExp(`^git@github\\.com:(${OWNER})/(${REPO})(?:\\.git)?$`),
];

/**
 * CMD-R6: the owner and repo of a GitHub address (`owner/repo`, `https://github.com/owner/repo[.git]`,
 * `git@github.com:owner/repo[.git]`), or null when the text is none of them.
 * @param {string} text
 * @returns {{owner: string, repo: string} | null}
 */
export const parseGithubAddress = (text) => {
  const match = ADDRESS_FORMS.map((form) => form.exec(text)).find(Boolean);
  return match ? { owner: match[1], repo: match[2] } : null;
};

/** CMD-R6, CMD-D4: the JSON to merge into the host file to declare a project (never written by nbs). */
export const configSnippet = (name, { owner, repo }) => JSON.stringify({ projects: { [name]: { github: `${owner}/${repo}` } } }, null, 2);

const sameRepo = (project, { owner, repo }) => project.owner.toLowerCase() === owner.toLowerCase() && project.repo.toLowerCase() === repo.toLowerCase();

/**
 * The declared project of that name, or why there is none, with the declared ones (pure).
 * @returns {{ok: true, project: object} | {ok: false, stop: string}}
 */
export const declaredProject = (config, name) => {
  const project = config.projects.find((candidate) => candidate.name === name);
  if (project) return { ok: true, project };
  const declared = config.projects.map((candidate) => candidate.name).join(", ") || "none";
  return { ok: false, stop: `a project declared in config/hosts/${config.hostName}.json (declared: ${declared})` };
};

/**
 * CMD-R6: the declared project an nbs project command is about, by GitHub address or by name (pure).
 * @param {{hostName: string, projects: Array<{name: string, owner: string, repo: string}>}} config parsed config
 * @param {string} target the address or name the user typed
 * @returns {{ok: true, project: object} | {ok: false, stop: string, snippet: string|null}} snippet: the JSON to add, when
 *   the address is valid and its name usable
 */
export const projectFor = (config, target) => {
  const hostFile = `config/hosts/${config.hostName}.json`;
  const address = parseGithubAddress(target);
  if (!address) {
    const found = declaredProject(config, target);
    return found.ok ? found : { ok: false, stop: `"${target}" is neither a GitHub address (owner/repo) nor ${found.stop}`, snippet: null };
  }
  const project = config.projects.find((candidate) => sameRepo(candidate, address));
  if (project) return { ok: true, project };
  const name = address.repo.toLowerCase();
  if (!PROJECT_NAME.test(name)) {
    return {
      ok: false,
      stop: `${address.owner}/${address.repo} is not declared in ${hostFile}, and "${name}" can't be its project name (${PROJECT_NAME_RULE}): add it there by hand under a name of your choice, then run again`,
      snippet: null,
    };
  }
  // A name already taken by another repo: the JSON would replace that project's entry, not add one (CMD-F8, CMD-D11).
  const taken = config.projects.find((candidate) => candidate.name === name);
  if (taken) {
    return {
      ok: false,
      stop: `${address.owner}/${address.repo} is not declared in ${hostFile}, and its name "${name}" is already the project of ${taken.owner}/${taken.repo}: add it there by hand under another name, then run again`,
      snippet: null,
    };
  }
  return { ok: false, stop: `${address.owner}/${address.repo} is not declared in ${hostFile}: add this to it (merged with the projects already there), then run again`, snippet: configSnippet(name, address) };
};

/**
 * CMD-R6: the steps of nbs project init and update, the same sequence (each script skips what is done).
 * The manual steps (main through nbs pr --sync, the Claude login) are printed by the scripts themselves; create-vm
 * waits for main in the mailbox (mainDecision).
 * @param {{name: string}} project
 */
// HRLY-R10: vm-log-key after create-vm (it copies the VM's pinned host key), before provision-vm (which authorizes it).
// HRLY-D4: install-host first, so the installed engine copy (what factory and the wrappers read) has the host file just edited.
export const projectSteps = (project) => [
  { step: "install-host", args: [] },
  ...["add-project", "create-vm", "authorize-vm", "vm-log-key", "provision-vm"].map((step) => ({ step, args: [project.name] })),
];

/**
 * HRLY-D12: whether a run prints the disk warnings: the runs the user starts by hand before work or a review
 * (`start <project>`, `review prepare [<project>]`, also typed as `meeting`, REV-S5, PRV-R3); never the timer's
 * `prepare --new` with no project.
 * @param {{command: string, action?: string, target?: string, onlyNew?: boolean}} commandLine a parsed command line (ok)
 */
export const warnsAboutDisks = ({ command, action, target, onlyNew }) =>
  command === "start" || (command === "review" && action === "prepare" && (Boolean(target) || !onlyNew));
