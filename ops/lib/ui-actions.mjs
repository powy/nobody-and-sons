// Interface V1, actions (spec docs/specs/UI-review-interface.md, UI-S2): which nbs command a button runs, the checks
// of a POST, the run page and the run files. Pure: the server (ops/lib/ui-server.mjs) does the I/O.
import { timingSafeEqual } from "node:crypto";
import { parseGithubAddress } from "./nbs-plan.mjs";
import { UI_ADDRESS, escapeHtml, page, pageHead } from "./ui.mjs";

/** UI-D9: a run still going after this long is stopped, with every process it started (nbs start waits at most 5 min for SSH, nbs stop 3 min for the shutdown). */
export const RUN_TIMEOUT_MINUTES = 60;

/** UI-R10: how many kept runs the home page links. */
export const RUNS_SHOWN = 20;

/** UI-R6: the longest form body read; the forms hold a few short fields. */
export const FORM_MAX_LENGTH = 4096;

// UI-R4: each button and the nbs command it runs. `target`: none, a declared project, or a GitHub address.
const ACTIONS = {
  start: { words: ["start"], target: "project" },
  stop: { words: ["stop"], target: "project" },
  "project-update": { words: ["project", "update"], target: "project" },
  "factory-update": { words: ["factory", "update"], target: "none" },
  "project-init": { words: ["project", "init"], target: "address" },
};

/** The page's form fields for each action, in the order shown. */
export const ACTION_NAMES = Object.keys(ACTIONS);

const resolveTarget = (kind, target, projects) => {
  if (kind === "none") return target ? { error: "this action takes no target" } : { words: [], fileTarget: null };
  if (kind === "project") {
    const project = projects.find((candidate) => candidate.name === target);
    return project ? { words: [project.name], fileTarget: project.name } : { error: "not a project declared on this host" };
  }
  const address = typeof target === "string" ? parseGithubAddress(target.trim()) : null;
  return address ? { words: [`${address.owner}/${address.repo}`], fileTarget: `${address.owner}-${address.repo}` } : { error: "not a GitHub address (owner/repo)" };
};

/**
 * UI-R4: the nbs command a form asks for, always a dry run in UI-S2. The arguments are fixed words, a declared
 * project's name, or `owner/repo` re-built from the parsed address: never the raw text.
 * @param {{action?: string, target?: string}} request
 * @param {{projects: Array<{name: string}>, hostName: string}} context
 * @returns {{ok: true, action: string, args: string[], label: string, fileTarget: string|null, dryRun: true} | {ok: false, error: string}}
 */
export const uiAction = (request, context) => {
  const spec = Object.hasOwn(ACTIONS, request.action ?? "") ? ACTIONS[request.action] : null;
  if (!spec) return { ok: false, error: "unknown action" };
  const resolved = resolveTarget(spec.target, request.target, context.projects);
  if (resolved.error) return { ok: false, error: resolved.error };
  const command = [...spec.words, ...resolved.words, "--dry-run"];
  return {
    ok: true,
    action: request.action,
    args: [...command, "--host", context.hostName],
    label: ["nbs", ...command].join(" "),
    fileTarget: resolved.fileTarget,
    dryRun: true,
  };
};

const sameToken = (given, expected) => {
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

/** UI-R5, UI-R10: how a run ended, the same words for the page and the run file. */
export const runOutcome = ({ status, signal, timedOut, error }) => {
  if (error) return `could not run: ${error}`;
  if (timedOut) return `stopped after ${RUN_TIMEOUT_MINUTES} min (time limit)`;
  return status === null ? `stopped by ${signal ?? "an unknown signal"}` : `exited with ${status}`;
};

/**
 * UI-R5: the end of the run page: how the run ended, what the page or the file missed, and the way back.
 * @param {{status: number|null, signal?: string|null, timedOut?: boolean, error?: string, fileError?: string, pageSkipped?: boolean}} result
 */
export const runPageEnd = (result) => {
  const notes = [
    ...(result.pageSkipped ? ["Part of the output was not shown here (the browser was reading slowly): the run file has all of it."] : []),
    ...(result.fileError ? [`The output was not kept in a run file: ${result.fileError}.`] : []),
  ];
  return [
    "</pre>",
    `<p><strong>nbs ${escapeHtml(runOutcome(result))}.</strong> ${result.status === 0 ? "" : "Read the reason above. "}<a href="/">Back to the projects</a></p>`,
    ...notes.map((note) => `<p class="problem">${escapeHtml(note)}</p>`),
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

// UI-S3 stubs (red tests).
export const REAL_TOKEN_MINUTES = 0;
export const realOffer = () => ({ kind: "none" });
export const issueRealToken = (pending) => ({ pending, token: "" });
export const redeemRealToken = () => ({ ok: false, error: "" });
export const terminalLines = () => ({ nbsLine: "", sudoLines: [] });
