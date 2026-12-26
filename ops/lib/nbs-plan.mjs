// Pure core of ops/nbs.mjs, the user's commands (spec docs/specs/CMD-user-commands.md, ADR-0011):
// the command line, and the steps each command composes.
import { parseArgs } from "node:util";
import { GITHUB_OWNER_PATTERN, GITHUB_REPO_PATTERN, PROJECT_NAME, PROJECT_NAME_RULE } from "./config.mjs";
import { report } from "./commands/report.ts";
import { isTaskId } from "./correct-plan.mjs";
import { DEFAULT_UI_PORT } from "./ui.mjs";

export const USAGE = [
  "Usage: node ops/nbs.mjs <command> [--host <name>] [--dry-run]",
  "  factory init|update                      set up or update the factory on this machine (install-host, vm-firewall, base image)",
  "  project init|update <owner/repo|name>    set up or update a project (add-project, create-vm, authorize-vm, vm-log-key, provision-vm)",
  "  project remove <project>                 delete the VM and its disk files, only once the mailbox holds every branch of it (needs the split layout)",
  "  start <project>                          start the work: the VM (if memory allows), main updated, the director",
  "  stop <project>                           stop the work: the director (asked to wrap up first), its branches pushed to the host, logs pulled, VM shut down",
  "  director start|stop <project>            start the director in the running VM, or stop it cleanly (asked to wrap up first)",
  "  director stop <project> --at <time>      schedule that clean stop in the VM (a systemd calendar time); --cancel removes it",
  "  ui [--port <n>]                          the interface on http://127.8.7.38:<n> (default 8738): every project's state",
  "  pr <project> <branch>...                 branches of the mailbox to GitHub, then their PRs, after one approval; main synced first (needs the split layout)",
  "  pr <project> --sync                      GitHub's main into the checkout, then into the mailbox, and the merged branches listed",
  "  correct <project> <task id> [--file <path>]  a review remark, or a blocked task's answer, for the director (the text from --file, standard input, or $VISUAL/$EDITOR)",
  "  review prepare [<project>] [--no-copy]   the review report of every project (or one): the work brought back first (the hourly pass), then the report (pushes nothing)",
  "  review prepare [<project>] --new         the same, for every project (or one), only when a checks record arrived (the hourly timer's run)",
  "  review push <project>                    the backup push and draft PRs on the backup repo for ready branches",
  "  meeting ...                              the old name of review: still works, says so",
  ...report.usage,
  "",
  "Each command runs the scripts in ops/ in order, printing each one; run it again after fixing a stop.",
  "Steps that need root run through sudo. --dry-run runs every step's own --dry-run, as you, and changes nothing.",
  'To type nbs: alias nbs="node <this checkout>/ops/nbs.mjs" in your shell\'s rc file.',
].join("\n");

// Each command: its action words (none for start), and what its one argument is (none for factory).
const COMMANDS = {
  factory: { actions: ["init", "update"] },
  project: { actions: ["init", "update", "remove"], target: "a GitHub address (owner/repo) or a project name" },
  start: { target: "a project name" },
  stop: { target: "a project name" },
  // CMD-R11, CMD-R12: the director alone, in a running VM.
  director: { actions: ["start", "stop"], target: "a project name", schedule: "stop" },
  // UI-R1: the interface; it changes nothing by itself (its actions have their own dry run, UI-Q6).
  ui: { port: true, noDryRun: true },
  // PRM-R1: a branch of the mailbox to GitHub, then its PR.
  // PRM-R6: the review, by hand: prepare (the report) and push (the user's pushes to the backup repo).
  // PRM-D19: --new, the timer's run: every project (or the one named), a report only when a checks record arrived.
  // REV-S5: once nbs meeting (OLD_NAMES).
  // PRV-R2: --no-copy, a prepare without the hourly pass first. PRV-R3: no project, every declared one.
  review: { actions: ["prepare", "push"], target: "a project name", onlyNew: "prepare", noCopy: "prepare", anyTarget: "prepare" },
  pr: { target: "a project name", branch: "a branch (<type>/<slug>)", branches: true, sync: true },
  // FLW-R7: a remark (or a blocked task's answer) into the director's corrections/ folder.
  correct: { target: "a project name", taskId: "a task id", file: true },
  // Declared in its own module, with its options and their checks.
  report: report.spec,
};

// REV-S5: the old names that still work, each as the command it became, for one release (PRV-R9: the timer itself is
// nbs-review since PRV-S4); the old name says so in one line (oldNameNote) and runs the same.
const OLD_NAMES = { meeting: "review" };

/** REV-S5: the one line the old name prints before its run, or null for every other command line. */
export const oldNameNote = (commandLine) =>
  commandLine?.oldName ? `nbs ${commandLine.oldName} is now nbs ${OLD_NAMES[commandLine.oldName]}: it runs the same` : null;

// UI-R1: the port of nbs ui, the default when absent; undefined when not a port number.
const parsePort = (text) => {
  if (text === undefined) return DEFAULT_UI_PORT;
  const port = /^[0-9]{1,5}$/.test(text) ? Number(text) : 0;
  return port >= 1 && port <= 65535 ? port : undefined;
};

/** CMD-R13: what a scheduled stop's time may hold: systemd calendar syntax, nothing the shell reads. */
const STOP_TIME = /^[A-Za-z0-9*][A-Za-z0-9 :*,.\/~+-]{0,63}$/;

/**
 * CMD-R1: the command line, parsed (pure).
 * @param {string[]} args process.argv without node and the script
 * @returns {{ok: true, help: true} | {ok: true, help: false, command: string, action?: string, target?: string, port?: number, host?: string, dryRun: boolean}
 *   | {ok: false, error: string}}
 */
export const parseCommandLine = (args) => {
  let parsed;
  try {
    parsed = parseArgs({ args, allowPositionals: true, options: { host: { type: "string" }, "dry-run": { type: "boolean" }, port: { type: "string" }, at: { type: "string" }, cancel: { type: "boolean" }, sync: { type: "boolean" }, new: { type: "boolean" }, file: { type: "string" }, "no-copy": { type: "boolean" }, ...report.options, help: { type: "boolean", short: "h" } } });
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
  const [action, ...rest] = spec.actions ? afterCommand : [undefined, ...afterCommand];
  if (spec.actions && !spec.actions.includes(action)) return refuse(`nbs ${command} expects ${spec.actions.join(" or ")}`);
  const [target, ...afterTarget] = spec.target ? rest : [undefined, ...rest];
  const syncing = Boolean(values.sync);
  if (syncing && !spec.sync) return refuse(`--sync is only for nbs pr`);
  // PRM-D15: nbs pr takes one branch or a batch of them.
  const [branch, ...afterBranch] = spec.branch && !syncing ? afterTarget : [undefined, ...afterTarget];
  // FLW-R7: nbs correct's task id, after the project.
  const [taskId, ...afterTaskId] = spec.taskId ? afterBranch : [undefined, ...afterBranch];
  const extra = spec.branches && !syncing ? [] : afterTaskId;
  const named = [command, action].filter(Boolean).join(" ");
  if (values.file !== undefined && !spec.file) return refuse("--file is only for nbs correct");
  const reportRefusal = report.checks.options.map((check) => check({ values, command, action, named })).find(Boolean);
  if (reportRefusal) return refuse(reportRefusal);
  const onlyNew = Boolean(values.new);
  if (onlyNew && (!spec.onlyNew || spec.onlyNew !== action)) return refuse("--new is only for nbs review prepare");
  const noCopy = Boolean(values["no-copy"]);
  if (noCopy && (!spec.noCopy || spec.noCopy !== action)) return refuse("--no-copy is only for nbs review prepare");
  // PRV-D4: the timer's run never starts the pass.
  if (noCopy && onlyNew) return refuse("--no-copy goes without --new: the --new run never refreshes the copy");
  // A command without anyTarget has it undefined, like its action: both checks are needed.
  const anyTarget = Boolean(spec.anyTarget) && spec.anyTarget === action;
  if (spec.target && !target && !onlyNew && !anyTarget) return refuse(`nbs ${named} expects ${spec.target}`);
  if (syncing && extra.length) return refuse(`nbs pr <project> --sync takes no branch (--sync brings main in)`);
  if (spec.branch && !syncing && !branch) return refuse(`nbs ${named} expects ${spec.branch} after the project`);
  if (spec.taskId && !taskId) return refuse(`nbs ${named} expects ${spec.taskId} after the project`);
  if (spec.taskId && !isTaskId(taskId)) return refuse(`not a task id (lowercase letters and digits, single dashes, at most 63): ${JSON.stringify(taskId)}`);
  if (extra.length) return refuse(`unexpected argument: ${extra[0]}`);
  if (values.port !== undefined && !spec.port) return refuse(`nbs ${named} has no --port`);
  if (values["dry-run"] && spec.noDryRun) return refuse(`nbs ${named} has no --dry-run: it changes nothing by itself`);
  // CMD-R13: --at and --cancel, only for nbs director stop, never both; the time checked here first, then in the VM.
  const scheduling = values.at !== undefined || values.cancel;
  // A command without a schedule has spec.schedule undefined, like its action: both checks are needed.
  if (scheduling && (!spec.schedule || spec.schedule !== action)) return refuse(`--at and --cancel are only for nbs director stop`);
  if (values.at !== undefined && values.cancel) return refuse("--at and --cancel can't go together");
  if (values.at !== undefined && !STOP_TIME.test(values.at)) return refuse(`--at expects a systemd calendar time (starting with a letter, a digit or *, then letters, digits, spaces and : - * , . / ~ + only, at most 64): ${JSON.stringify(values.at)}`);
  const port = spec.port ? parsePort(values.port) : null;
  if (port === undefined) return refuse("--port expects a number from 1 to 65535");
  return {
    ok: true,
    help: false,
    command,
    ...(oldName ? { oldName } : {}),
    ...(action ? { action } : {}),
    ...(target ? { target } : {}),
    ...(branch ? { branch } : {}),
    ...(spec.branches && branch ? { branches: [branch, ...afterBranch] } : {}),
    ...(spec.sync ? { sync: syncing } : {}),
    ...(spec.taskId ? { taskId, file: values.file ?? null } : {}),
    ...(spec.onlyNew ? { onlyNew } : {}),
    ...(spec.noCopy ? { noCopy } : {}),
    ...(port ? { port } : {}),
    ...(command === report.name ? { since: values.since ?? null, json: Boolean(values.json) } : {}),
    host: values.host,
    dryRun: Boolean(values["dry-run"]),
    ...(spec.schedule ? { stopAt: values.at ?? null, cancel: Boolean(values.cancel) } : {}),
  };
};

/** CMD-R3: why nbs refuses to run as this user id, or null. */
export const rootRefusal = (uid) =>
  uid === 0 ? "nbs runs as you, not as root: run it without sudo (it runs the steps that need root through sudo itself)." : null;

/**
 * CMD-R5, CMD-D3, PRN-R12: the steps of nbs factory init and update, the same sequence, ending with the prune timer. build-base-image is decided just before
 * it runs (baseImageDecision), once the steps before it have installed libvirt.
 */
export const factorySteps = () => [{ step: "install-host" }, { step: "vm-firewall" }, { step: "build-base-image" }, { step: "prune-timer" }, { step: "review-timer" }, { step: "sync-main-timer" }];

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
