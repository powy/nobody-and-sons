// Interface V1, actions (spec docs/specs/UI-review-interface.md, UI-S2): which nbs command a button runs, the checks
// of a POST, the run page and the run files. Pure but for the stylesheet's address in each page, read once from
// ops/static/ (RMT-D18): the server (ops/lib/ui-server.mjs) does the I/O.
import { timingSafeEqual } from "node:crypto";
import { factorySteps, parseGithubAddress, projectFor, projectSteps } from "./nbs-plan.mjs";
import { STEPS, shellLine, stepInvocation } from "./nbs-steps.mjs";
import { UI_ADDRESS, escapeHtml, page, pageHead } from "./ui.mjs";

/** UI-D9: a run still going after this long is stopped, with every process it started (nbs start waits at most 5 min for SSH, nbs stop 3 min for the shutdown). */
export const RUN_TIMEOUT_MINUTES = 60;

/** UI-R10: how many kept runs the home page links. */
export const RUNS_SHOWN = 20;

/** UI-R6: the longest form body read; the forms hold a few short fields. */
export const FORM_MAX_LENGTH = 4096;

// UI-R4, UI-R8: each button, the nbs command it runs, its target (none, a declared project, or a GitHub address), and
// how it runs for real: from the page after its dry run (no root step), in a terminal (a root step: the interface never
// holds root), or at once (PRV-D10: the click is the real run, no dry run first).
const ACTIONS = {
  start: { words: ["start"], target: "project", real: "page" },
  stop: { words: ["stop"], target: "project", real: "page" },
  "project-update": { words: ["project", "update"], target: "project", real: "terminal" },
  "factory-update": { words: ["factory", "update"], target: "none", real: "terminal" },
  "project-init": { words: ["project", "init"], target: "address", real: "terminal" },
  // PRN-R9: prune is its own script (ops/prune.mjs, its CLI the contract): no nbs subcommand; no root step.
  // replans: its real run works out its plan again, under the pool's lock (PRN-R3): the dry run is not a promise.
  prune: { words: [], target: "none", real: "page", script: "prune", replans: true },
  // PRV-R7: its one root step is sudo -n (LOGS-D6): it never prompts, and without a ticket the report comes from the
  // last copy, said in its summary line (PRV-Q2). It only copies the logs and writes reports: no dry run (PRV-D10).
  "review-prepare": { words: ["review", "prepare"], target: "project", real: "at-once" },
  "review-prepare-all": { words: ["review", "prepare"], target: "none", real: "at-once" },
};

/** Whether the target of an action is typed by the user, not written in its form (RMT-R7). */
export const hasTypedTarget = (action) => Object.hasOwn(ACTIONS, action ?? "") && ACTIONS[action].target === "address";

// What a run is called on the page and in its file: the script's command, then its words.
const labelWords = (script, command) => (script === "nbs" ? ["nbs", ...command] : [script, ...command]);

/** UI-R7, PRN-D15: what a real run is called: on its button, its page and its file. */
export const realLabel = (action) => labelWords(action.script ?? "nbs", action.command).join(" ");

/** UI-R7: how long a real run stays available after its dry run. */
export const REAL_TOKEN_MINUTES = 10;

// projectName: the project the steps act on (UI-R8): declared, or for an address the declared one with that repo, else
// the repo's name (CMD-R6).
const resolveTarget = (kind, target, projects) => {
  if (kind === "none") return target ? { error: "this action takes no target" } : { words: [], fileTarget: null, projectName: null };
  if (kind === "project") {
    const project = projects.find((candidate) => candidate.name === target);
    return project ? { words: [project.name], fileTarget: project.name, projectName: project.name } : { error: "not a project declared on this host" };
  }
  const address = typeof target === "string" ? parseGithubAddress(target.trim()) : null;
  if (!address) return { error: "not a GitHub address (owner/repo)" };
  // UI-F20: the project as nbs itself finds it (CMD-R6: case doesn't matter), so the sudo lines name the same one.
  const withRepo = projects.filter((project) => project.owner && project.repo);
  const found = projectFor({ hostName: "", projects: withRepo }, `${address.owner}/${address.repo}`);
  return { words: [`${address.owner}/${address.repo}`], fileTarget: `${address.owner}-${address.repo}`, projectName: found.ok ? found.project.name : address.repo.toLowerCase() };
};

/**
 * UI-R4: the nbs command a form asks for: its dry run (UI-R7), or the real run of an action without one (PRV-D10). The
 * arguments are fixed words, a declared project's name, or `owner/repo` re-built from the parsed address: never the raw text.
 * @param {{action?: string, target?: string}} request
 * @param {{projects: Array<{name: string}>, hostName: string}} context
 * @returns {{ok: true, action: string, args: string[], label: string, fileTarget: string|null, dryRun: boolean} | {ok: false, error: string}}
 */
export const uiAction = (request, context) => {
  const spec = Object.hasOwn(ACTIONS, request.action ?? "") ? ACTIONS[request.action] : null;
  if (!spec) return { ok: false, error: "unknown action" };
  const resolved = resolveTarget(spec.target, request.target, context.projects);
  if (resolved.error) return { ok: false, error: resolved.error };
  const command = [...spec.words, ...resolved.words];
  const script = spec.script ?? "nbs";
  const dryRun = spec.real !== "at-once";
  const flags = dryRun ? ["--dry-run"] : [];
  return {
    ok: true,
    action: request.action,
    script,
    command,
    args: [...command, ...flags, "--host", context.hostName],
    label: [...labelWords(script, command), ...flags].join(" "),
    fileTarget: resolved.fileTarget,
    projectName: resolved.projectName,
    hostName: context.hostName,
    dryRun,
  };
};

/**
 * UI-R7, UI-R8: what the end of a run offers: a real run from the page (a dry run of start or stop that ended with
 * exit 0), the lines to run in a terminal (a command with a root step, after a clean dry run), or nothing.
 * @returns {{kind: "real" | "terminal" | "none"}}
 */
export const realOffer = (action, result) => {
  if (!action.dryRun || result.status !== 0) return { kind: "none" };
  const spec = ACTIONS[action.action];
  if (spec.real !== "page") return { kind: "terminal" };
  return spec.replans ? { kind: "real", replans: spec.replans } : { kind: "real" };
};

/**
 * UI-R7: a one-time token for the real run of a dry run that offers one, added to the pending ones (a new map; the
 * expired ones dropped). The token itself comes from the caller (random bytes).
 * @param {Map<string, {action: object, created: number}>} pending
 */
export const issueRealToken = (pending, action, { now, token }) => {
  if (realOffer(action, { status: 0 }).kind !== "real") throw new Error(`no real run from the page for ${action.label}`);
  const alive = [...pending].filter(([, entry]) => now - entry.created <= REAL_TOKEN_MINUTES * 60 * 1000);
  return { pending: new Map([...alive, [token, { action, created: now }]]), token };
};

/**
 * UI-R7: the real action a token stands for, used up at once (the new map no longer holds it); refused when unknown,
 * expired, or issued for another host.
 */
export const redeemRealToken = (pending, token, { now, hostName }) => {
  const entry = typeof token === "string" ? pending.get(token) : undefined;
  if (!entry) return { ok: false, error: "this real run is unknown or was already started: run its dry run again" };
  if (now - entry.created > REAL_TOKEN_MINUTES * 60 * 1000) return { ok: false, error: `this real run was offered more than ${REAL_TOKEN_MINUTES} minutes ago: run its dry run again` };
  if (entry.action.hostName !== hostName) return { ok: false, error: "this real run was offered for another host" };
  const rest = new Map([...pending].filter(([key]) => key !== token));
  const { action } = entry;
  return {
    ok: true,
    pending: rest,
    action: { ...action, args: [...action.command, "--host", hostName], label: realLabel(action), dryRun: false },
  };
};

/**
 * RMT-R8: what a form asks, as the log of remote acts names it: its run's label and project, whether it may start or
 * not. What can't be resolved is named by its action alone, never by what was typed: the form's token must be checked
 * first (isDeviceForm), which makes `fields.action` one the page wrote.
 * @param {Map<string, {action: object, created: number}>} pending the real runs offered
 * @param {{action?: string, target?: string, real?: string}} fields
 * @param {{projects: Array<{name: string}>, hostName: string}} context see uiAction
 * @returns {{what: string, project: string|null}}
 */
export const whatIsAsked = (pending, fields, context) => {
  if (fields.real !== undefined) {
    const action = pending.get(fields.real)?.action;
    return action ? { what: realLabel(action), project: action.projectName } : { what: "a real run", project: null };
  }
  const action = uiAction(fields, context);
  return action.ok ? { what: action.label, project: action.projectName } : { what: fields.action, project: null };
};

/**
 * UI-R8: what to type in a terminal for a command with a root step: the one nbs line running every step in order
 * (recommended: root and user steps alternate), then the sudo lines of its root steps, as nbs runs them (CMD-R3).
 * @param {{repoDir: string, userNode: string, factoryNode: string|null, hostName: string}} where
 */
export const terminalLines = (action, { repoDir, userNode, factoryNode, hostName }) => {
  const steps = action.action === "factory-update" ? factorySteps() : projectSteps({ name: action.projectName });
  const sudoLines = steps
    .filter(({ step }) => STEPS[step].root)
    .map((step) => stepInvocation(step, { repoDir, userNode, factoryNode, host: hostName, dryRun: false }))
    .map((invocation) => shellLine([invocation.command, ...invocation.args]));
  return { nbsLine: shellLine(["node", `${repoDir}/ops/nbs.mjs`, ...action.command, "--host", hostName]), sudoLines };
};

/** Whether a token given is the one expected, compared in constant time. */
export const sameToken = (given, expected) => {
  if (typeof given !== "string") return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
};

/**
 * UI-R6: why a POST is refused, or null. The form token always; Origin and Sec-Fetch-Site when the browser sends them.
 * @param {{headers: object, token?: string, formToken: string, port: number}} input
 */
export const checkPost = ({ headers, token, formToken, port }) => {
  if (!sameToken(token, formToken)) return "the form's token is missing or out of date: reload the page";
  if (headers.origin !== undefined && headers.origin !== `http://${UI_ADDRESS}:${port}`) return "the request comes from another site";
  if (headers["sec-fetch-site"] !== undefined && headers["sec-fetch-site"] !== "same-origin") return "the browser says the request isn't from this page";
  return null;
};

/** UI-R6: a URL-encoded form body as fields, or null when too long. */
export const parseForm = (body) => (body.length > FORM_MAX_LENGTH ? null : Object.fromEntries(new URLSearchParams(body)));

/** UI-R5: the run page up to its output, which follows inside the <pre> as it comes. */
export const runPageStart = ({ label }) => `${pageHead(`nbs: ${label}`)}<p><a href="/">Back</a></p>\n<h1>${escapeHtml(label)}</h1>\n<pre>`;

// UI-R7, UI-R8: the end of a clean dry run: the real run's form, or the lines to type in a terminal.
const offerHtml = (offer) => {
  if (offer.kind === "real") {
    return [
      offer.replans
        ? `<p>A real run works out its plan again under the pool's lock, by the same keep rules: it may differ from the plan above if a build or another prune ran since. Real run, available ${REAL_TOKEN_MINUTES} minutes, once:</p>`
        : `<p>The plan above is what a real run does now. Real run, available ${REAL_TOKEN_MINUTES} minutes, once:</p>`,
      '<form method="post" action="/run">',
      `<input type="hidden" name="token" value="${escapeHtml(offer.formToken)}">`,
      `<input type="hidden" name="real" value="${escapeHtml(offer.realToken)}">`,
      `<button>Run for real: ${escapeHtml(offer.label)}</button>`,
      "</form>",
    ];
  }
  if (offer.kind === "terminal") {
    return [
      "<p>This command has steps that need root: the interface never runs them. In a terminal on this host, run:</p>",
      `<pre>${escapeHtml(offer.nbsLine)}</pre>`,
      "<p>It asks for your password at each root step, which it runs through sudo as follows (for information):</p>",
      `<pre>${offer.sudoLines.map(escapeHtml).join("\n")}</pre>`,
    ];
  }
  return [];
};

/** UI-R5, UI-R10: how a run ended, the same words for the page and the run file. */
export const runOutcome = ({ status, signal, timedOut, error }) => {
  if (error) return `could not run: ${error}`;
  if (timedOut) return `stopped after ${RUN_TIMEOUT_MINUTES} min (time limit)`;
  return status === null ? `stopped by ${signal ?? "an unknown signal"}` : `exited with ${status}`;
};

/**
 * UI-R5: the end of the run page: how the run ended, what the page or the file missed, and the way back.
 * @param {{status: number|null, signal?: string|null, timedOut?: boolean, error?: string, fileError?: string, pageSkipped?: boolean}} result
 * @param {string} script the command that ran: nbs, or prune (PRN-D15)
 */
export const runPageEnd = (result, offer = { kind: "none" }, script = "nbs", extraHtml = "") => {
  const notes = [
    ...(result.pageSkipped ? ["Part of the output was not shown here (the browser was reading slowly): the run file has all of it."] : []),
    ...(result.fileError ? [`The output was not kept in a run file: ${result.fileError}.`] : []),
  ];
  return [
    "</pre>",
    `<p><strong>${escapeHtml(script)} ${escapeHtml(runOutcome(result))}.</strong> ${result.status === 0 ? "" : "Read the reason above. "}<a href="/">Back to the projects</a></p>`,
    ...notes.map((note) => `<p class="problem">${escapeHtml(note)}</p>`),
    ...offerHtml(offer),
    // PRV-R7: the links to the reports a real prepare wrote, already made safe (ui-reports.ts).
    ...(extraHtml ? [extraHtml] : []),
    "</body></html>",
  ].join("\n");
};

/** UI-R5: a piece of the command's output, made safe for the page as it is streamed. */
export const runPageChunk = (text) => escapeHtml(text);

/** UI-R9: whether an action may start, from the one running (or null): one at a time, 409 otherwise. */
export const admitRun = (running) => (running ? { ok: false, status: 409, page: busyPage(running) } : { ok: true });

/** UI-R9: the page refusing an action while another runs. */
export const busyPage = (running) =>
  page("nbs: busy", `<h1>Another command is running</h1><p><code>${escapeHtml(running.label)}</code>, started ${escapeHtml(running.started)}. Wait for it to end, then try again. <a href="/">Back</a></p>`);

/** UI-R10: the folder of the run files, from the environment (XDG base directories) and the user's home. */
export const runsDir = (env, home) => {
  const base = env.XDG_STATE_HOME?.startsWith("/") ? env.XDG_STATE_HOME : `${home}/.local/state`;
  return `${base}/nbs/ui-runs`;
};

/** UI-R10: the name a run's file is served under; the only names /runs/ ever serves. */
export const RUN_FILE = /^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z_[a-z-]+(_[a-z0-9._-]+)?_(dry-run|real)\.log$/;

/** UI-R10: a run file's name: date, action, target as resolved by uiAction (never the raw text), dry or real. */
export const runFileName = (date, action) => {
  const stamp = date.toISOString().replaceAll(":", "-").replace(".", "-");
  const target = action.fileTarget ? `_${action.fileTarget.toLowerCase().replace(/[^a-z0-9._-]/g, "-")}` : "";
  return `${stamp}_${action.action}${target}_${action.dryRun ? "dry-run" : "real"}.log`;
};

/** UI-R10: the run files to link, newest first (their names start with the date). */
export const latestRuns = (names) =>
  names
    .filter((name) => RUN_FILE.test(name))
    .sort()
    .reverse()
    .slice(0, RUNS_SHOWN);

/**
 * UI-R7, UI-R9: whether a real run starts now: refused with 409 while a command runs (its token kept for later), with
 * 403 when the token isn't valid; otherwise the real action, its token used up.
 * @returns {{ok: true, action: object, pending: Map} | {ok: false, status: number, page?: string, error?: string, pending: Map}}
 */
export const startReal = (pending, running, token, context) => {
  const admitted = admitRun(running);
  if (!admitted.ok) return { ...admitted, pending };
  const redeemed = redeemRealToken(pending, token, context);
  // UI-F23: a real run ends every other offer: the plans they showed may no longer hold once it has run.
  return redeemed.ok ? { ...redeemed, pending: new Map() } : { ok: false, status: 403, error: redeemed.error, pending };
};

/** UI-D10: the file, in the runs folder, naming the process group of the command running (never served: not a run file). */
export const RUNNING_MARKER = "running.json";

/**
 * UI-D10: the command a marker names, while it may still run: from this boot, and either the server that wrote it or
 * the command's group leader still alive as the very process recorded (same start time: a process ID reused after a
 * reboot or a wrap-around never counts). Left by a killed server, it still counts as running (one at a time, UI-R9);
 * past the time limit (UI-D9) it is `overdue`, for the server to stop. Null when there is none or the file isn't one.
 * @param {string|null} text the marker's content
 * @param {{bootId: string, startTimeOf: (pid: number) => string|null, now: number, markerPath: string}} probe
 * @returns {{label: string, started: string, pgid: number|null, overdue: boolean, act?: string} | null} act: the id of
 *   its act in the log of remote acts (RMT-R8), when a paired device started it
 */
export const runningFromMarker = (text, { bootId, startTimeOf, now, markerPath }) => {
  let marker;
  try {
    marker = JSON.parse(text ?? "");
  } catch {
    return null;
  }
  const pid = (value) => Number.isInteger(value) && value > 1;
  const valid =
    typeof marker?.label === "string" &&
    typeof marker.started === "string" &&
    typeof marker.bootId === "string" &&
    pid(marker.holder?.pid) &&
    typeof marker.holder.start === "string" &&
    (marker.pgid === null || (pid(marker.pgid) && typeof marker.pgidStart === "string"));
  if (!valid || marker.bootId !== bootId) return null;
  const holderAlive = startTimeOf(marker.holder.pid) === marker.holder.start;
  const leaderAlive = marker.pgid !== null && startTimeOf(marker.pgid) === marker.pgidStart;
  if (!holderAlive && !leaderAlive) return null;
  const overdue = leaderAlive && !holderAlive && now - Date.parse(marker.started) > RUN_TIMEOUT_MINUTES * 60 * 1000;
  return {
    label: marker.label,
    started: holderAlive ? marker.started : `${marker.started}, left by an earlier nbs ui that was stopped (${markerPath} names it)`,
    pgid: leaderAlive ? marker.pgid : null,
    overdue,
    ...(typeof marker.act === "string" ? { act: marker.act } : {}),
  };
};
