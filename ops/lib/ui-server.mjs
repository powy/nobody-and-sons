// Interface V1, imperative part (spec docs/specs/UI-review-interface.md): reads the host's facts and serves the pages
// built by ops/lib/ui.mjs, and runs the nbs commands the page asks for (ops/lib/ui-actions.mjs). Runs as the user,
// never as root; listens on its own loopback address only (UI-R1, UI-D7).
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createWriteStream, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { homedir } from "node:os";
import { finished } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { quietly, readPlainFile } from "./host.mjs";
import { factoryPaths, NODE_BIN, userStatePaths, workspacePaths } from "./layout.mjs";
import { userStateRefusal } from "./user-state.mjs";
import { observeBaseImage, observeDomain } from "./nbs-vm.mjs";
import { parseMemAvailableKiB } from "./nbs-vm-plan.mjs";
import {
  FORM_MAX_LENGTH,
  RUN_FILE,
  RUN_TIMEOUT_MINUTES,
  admitRun,
  checkPost,
  issueRealToken,
  realLabel,
  realOffer,
  RUNNING_MARKER,
  runningFromMarker,
  startReal,
  terminalLines,
  latestRuns,
  whatIsAsked,
  parseForm,
  runFileName,
  runOutcome,
  runPageChunk,
  runPageEnd,
  runPageStart,
  uiAction,
} from "./ui-actions.mjs";
import {
  SECURITY_HEADERS,
  UI_ADDRESS,
  authorizeRequest,
  baseImageExists,
  cookieValue,
  isPagePath,
  parseBareBranches,
  refusalPage,
  parseDisksRecord,
  parseLastPrune,
  renderHome,
  requestPath,
  securityHeaderLines,
  tokenOfForm,
  withHomeScreenLinks,
} from "./ui.mjs";
import { vmName } from "./vm-content.mjs";
import { portInUse } from "./ui-service-plan.ts";
import { reportLinksHtml, reportRequest, reportsSince } from "./ui-reports.ts";
import { PREPARE_BUSY } from "./prepare-review.ts";
import { loadStaticFiles, staticFileAt } from "./ui-static.ts";
import { callerOf, classifyRequest, countUnknownDevice, hostForLog, isLocked, isRemoteHost } from "./ui-access.ts";
import { deviceFormTokens, isDeviceForm } from "./ui-device-forms.ts";
import { withoutUnseen } from "./ui-devices.ts";
import { withOwnLine, routeForLog } from "./ui-audit.ts";
import { appendAct, appendRefusal, readActs, readRefusals } from "./ui-audit-io.ts";
import { devicesPage } from "./ui-devices-page.ts";
import { DEVICE_COOKIE, DEVICE_DAYS, deviceCookie, isSeenDue, pairPage } from "./ui-pairing.ts";
import { pairDevice, readStore, recordSeen, removeUnseen } from "./ui-pairing-io.ts";

// UI-R3: the branches in the project's bare repo, read as the user (group factory). The repo belongs to factory, so
// git is told this one folder is trusted; nothing is written.
const readBareBranches = (bareRepo) => {
  const result = spawnSync("git", ["-c", `safe.directory=${bareRepo}`, `--git-dir=${bareRepo}`, "for-each-ref", "--format=%(refname)", "refs/heads/"], { encoding: "utf8", timeout: 10000 });
  if (result.status === 0) return { branches: parseBareBranches(result.stdout) };
  const reason = (result.stderr || result.error?.message || `git exited with ${result.status}`).trim().split("\n").at(-1);
  return { branches: null, branchesError: reason };
};

const NBS = fileURLToPath(new URL("../nbs.mjs", import.meta.url));
const PRUNE = fileURLToPath(new URL("../prune.mjs", import.meta.url));
const RELAY = fileURLToPath(new URL("./ui-relay.ts", import.meta.url));

/** PRN-R9: the records the home page reads are small; anything larger is not one of them. */
const RECORD_MAX = 1024 * 1024;

// PRN-R9: a record: null when there is none yet, else its parsed content or why it can't be read.
const readRecord = (path, parse) => {
  const text = readPlainFile(path, RECORD_MAX);
  // Only a missing file is "not yet": a link, a FIFO or a folder in its place is a problem to see (S6 review).
  if (text === null) return quietly(() => lstatSync(path), null) === null ? null : { error: `${path} is not a regular file` };
  if (text === undefined) return { error: `${path} can't be read (access, or over 1 MiB)` };
  return parse(text);
};
/** PRN-R9, HRLY-D12: the hourly service's disks record (in its index: the user is in group factory), null if none yet. */
export const readDisksRecord = (config) => readRecord(join(factoryPaths(config).index, "disks.json"), parseDisksRecord);
const REPO_DIR = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");

// UI-D10: this boot's identity, and a process's start time (field 22 of /proc/<pid>/stat, after the command name,
// which may hold spaces): together they tell the very process recorded from another that got its ID later.
const readBootId = () => quietly(() => readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim(), "unknown");
const startTimeOf = (pid) =>
  quietly(() => {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
    return stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19] ?? null;
  }, null);

/** UI-D9: SIGTERM to a whole process group, then SIGKILL if it is still there after the grace time. */
const stopGroup = (pgid) => {
  const signal = (name) => quietly(() => process.kill(-pgid, name), null);
  signal("SIGTERM");
  setTimeout(() => signal("SIGKILL"), KILL_GRACE_MS).unref();
};

const markerPath = (server) => `${server.runs}/${RUNNING_MARKER}`;
/** UI-D10: the command the marker of this runs folder names, while it may still run, or null. Changes nothing. */
export const markedRun = (runs) => runningFromMarker(readMarker({ runs }), { bootId: readBootId(), startTimeOf, now: Date.now(), markerPath: markerPath({ runs }) });
const readMarker = (server) => quietly(() => readFileSync(markerPath(server), "utf8"), null);

/**
 * UI-D10: a command a killed server left behind, from the marker. A stale marker is removed; a command past its time
 * limit (UI-D9) is stopped, as its own server would have done.
 */
const leftBehind = (server) => {
  if (!existsSync(markerPath(server))) return null;
  const left = runningFromMarker(readMarker(server), { bootId: server.bootId, startTimeOf, now: Date.now(), markerPath: markerPath(server) });
  if (!left) {
    quietly(() => rmSync(markerPath(server), { force: true }), null);
    return null;
  }
  if (left.overdue) {
    server.complain(`nbs ui: ${left.label}, left by an earlier nbs ui, is past its time limit: stopping it.`);
    stopGroup(left.pgid);
  }
  return left;
};

/** RMT-R1: how often the service looks for a command left behind past its limit, without anyone asking. */
export const MARKER_CHECK_MS = 60 * 1000;
/** RMT-R1, UI-D10: stops a command left behind past its limit and removes a stale marker, for a process that serves no page. */
export const sweepLeftBehind = ({ runs, complain }) => leftBehind({ runs, complain, bootId: readBootId() });

/** UI-R9, UI-D10: the command running: this server's, or one a killed server left behind. */
const currentRun = (server) => server.running ?? leftBehind(server);

/**
 * UI-D10: takes the marker as a lock before the command starts (created only if absent, so two servers sharing the
 * runs folder never both get in; never through a link planted there). Retried once after a stale marker is removed.
 * act: its id in the log of remote acts, when it has one: how another server tells that this act still runs (RMT-R8).
 * @returns {{ok: true} | {ok: false, running: object}}
 */
const claimMarker = (server, action, started, act) => {
  const marker = { bootId: server.bootId, holder: { pid: process.pid, start: startTimeOf(process.pid) }, pgid: null, pgidStart: null, label: action.label, started, act };
  for (const attempt of [1, 2]) {
    try {
      writeFileSync(markerPath(server), JSON.stringify(marker), { flag: "wx", mode: 0o600 });
      return { ok: true, marker };
    } catch (error) {
      if (error.code !== "EEXIST") {
        server.complain(`nbs ui: cannot write ${markerPath(server)} (${error.message}): a restarted nbs ui would not know this command runs.`);
        return { ok: true, marker: null };
      }
      const left = leftBehind(server);
      if (left) return { ok: false, running: left };
      if (attempt === 2) break;
    }
  }
  return { ok: false, running: { label: "a command of another nbs ui", started: "just now" } };
};

/** UI-D10: the command's process group, recorded once it has started (written whole: renamed over the marker). */
const recordGroup = (server, marker, pgid) => {
  const temporary = `${markerPath(server)}.${process.pid}.tmp`;
  try {
    writeFileSync(temporary, JSON.stringify({ ...marker, pgid, pgidStart: startTimeOf(pgid) }), { flag: "wx", mode: 0o600 });
    renameSync(temporary, markerPath(server));
  } catch (error) {
    quietly(() => rmSync(temporary, { force: true }), null);
    server.complain(`nbs ui: cannot record the running command in ${markerPath(server)}: ${error.message}`);
  }
};

/** UI-D10: the run is over: the marker goes (only this server's), and the next action is admitted. Safe to call twice. */
const releaseRun = (server) => {
  const marker = quietly(() => JSON.parse(readMarker(server) ?? "null"), null);
  if (marker?.holder?.pid === process.pid) quietly(() => rmSync(markerPath(server), { force: true }), null);
  server.running = null;
};

/**
 * UI-R7, UI-R8: what the end of a run offers, with what it needs: a fresh one-time token kept in the server's pending
 * ones for a real run, or the terminal lines (sudo through the factory's Node once install-host has put it there).
 * formToken: what the page's forms carry (FormToken, ui.mjs).
 */
const offerFor = (server, action, result, formToken) => {
  const offer = realOffer(action, result);
  if (offer.kind === "real") {
    const issued = issueRealToken(server.pending, action, { now: Date.now(), token: randomBytes(24).toString("base64url") });
    server.pending = issued.pending;
    return { ...offer, label: realLabel(action), realToken: issued.token, formToken: tokenOfForm(formToken, { real: issued.token }) };
  }
  if (offer.kind === "terminal") {
    const where = { repoDir: REPO_DIR, userNode: process.execPath, factoryNode: existsSync(NODE_BIN) ? NODE_BIN : null, hostName: server.config.hostName };
    return { kind: "terminal", ...terminalLines(action, where) };
  }
  return offer;
};

/** UI-R10: the run files kept, newest first; none when the folder doesn't exist yet. */
const keptRuns = (folder) => (existsSync(folder) ? latestRuns(readdirSync(folder)) : []);

/** UI-R3: what the home page shows, read fresh at each load, without root and without SSH (UI-D3). */
const readFacts = (config) => {
  const pool = observeBaseImage(config.libvirtPool);
  return {
    hostName: config.hostName,
    memAvailableKiB: quietly(() => parseMemAvailableKiB(readFileSync("/proc/meminfo", "utf8")), null),
    factory: { baseImage: baseImageExists(pool), ...(pool.error ? { poolError: pool.error } : {}) },
    projects: config.projects.map((project) => ({
      name: project.name,
      github: `${project.owner}/${project.repo}`,
      memoryGiB: project.vm.memoryGiB,
      ...observeDomain(vmName(project.name)),
      ...readBareBranches(workspacePaths(config, project.name).mailbox),
    })),
    // PRN-R9: the hourly service's disks record (in its index: the user is in group factory) and prune's last report.
    disks: readDisksRecord(config),
    lastPrune: readRecord(join(userStatePaths(config, process.env, homedir()).prune, "last.json"), parseLastPrune),
    remoteAccess: config.ui?.remote !== undefined,
    now: new Date(),
  };
};

/** RMT-R10: the answers to requests of the remote name, whose pages can be installed on a home screen. */
const remoteAnswers = new WeakSet();
/** A page, or its beginning, as this answer sends it. */
const pageFor = (response, html) => (remoteAnswers.has(response) ? withHomeScreenLinks(html) : html);

/** body: a page, an empty text, or a static file's content. */
const send = (response, status, body, extraHeaders = {}) => {
  response.writeHead(status, { ...SECURITY_HEADERS, "Content-Type": "text/html; charset=utf-8", ...extraHeaders });
  response.end(typeof body === "string" ? pageFor(response, body) : body);
};

// UI-R4: no graphical prompt either: git and ssh may open one (askpass) when a desktop session is visible.
const childEnvironment = (env) => {
  const { DISPLAY: _display, WAYLAND_DISPLAY: _wayland, SSH_ASKPASS: _askpass, GIT_ASKPASS: _gitAskpass, ...rest } = env;
  return { ...rest, GIT_TERMINAL_PROMPT: "0", SSH_ASKPASS_REQUIRE: "never" };
};

/** UI-D9: after SIGTERM, how long a run's processes get before SIGKILL. */
const KILL_GRACE_MS = 10000;

/**
 * UI-R4, UI-D9: runs a command with stdin closed and no terminal: in a session of its own (`detached`), so opening
 * /dev/tty fails and ssh, sudo or git can't prompt and wait. Passes its output (stdout and stderr, as text) on as it
 * comes. Past `timeoutMs`, or when `onStart`'s stop function is called, its whole process group gets SIGTERM, then
 * SIGKILL. Resolves when it has ended: exit status or signal, `timedOut`, or `error` when it couldn't start.
 * @param {{command: string, args: string[], onOutput: (text: string) => void, timeoutMs?: number, onStart?: (stop: () => void, pgid: number) => void}} options
 */
export const runChild = ({ command, args, onOutput, timeoutMs, onStart }) =>
  new Promise((resolve) => {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"], detached: true, env: childEnvironment(process.env) });
    let timedOut = false;
    const signalGroup = (signal) => {
      try {
        process.kill(-child.pid, signal);
      } catch {
        // Already gone.
      }
    };
    const stop = () => {
      signalGroup("SIGTERM");
      setTimeout(() => signalGroup("SIGKILL"), KILL_GRACE_MS).unref();
    };
    const timer = timeoutMs
      ? setTimeout(() => {
          timedOut = true;
          stop();
        }, timeoutMs)
      : null;
    for (const stream of [child.stdout, child.stderr]) {
      stream.setEncoding("utf8");
      stream.on("data", onOutput);
    }
    child.on("error", (error) => {
      clearTimeout(timer);
      resolve({ status: null, signal: null, error: error.message });
    });
    child.on("close", (status, signal) => {
      clearTimeout(timer);
      // The group may still hold processes the command left behind: they go with it.
      signalGroup("SIGKILL");
      resolve({ status, signal, ...(timedOut ? { timedOut } : {}) });
    });
    if (child.pid) onStart?.(stop, child.pid);
  });

/** UI-R6: a form body, read up to its limit; null when longer or when the client left before sending it all. */
const readBody = (request) =>
  new Promise((resolve) => {
    let body = "";
    request.setEncoding("utf8");
    request.on("data", (chunk) => {
      body += chunk;
      if (body.length > FORM_MAX_LENGTH) resolve(null);
    });
    request.on("end", () => resolve(body.length > FORM_MAX_LENGTH ? null : body));
    request.on("close", () => resolve(null));
    request.on("error", () => resolve(null));
  });

/**
 * UI-R5: the page side of a run. Output goes to the browser while it keeps up; when it reads slowly, chunks are left
 * out (the run file has them all) rather than piled up in memory, and the page says so at the end.
 */
const pageWriter = (response) => {
  const state = { waiting: false, skipped: false };
  const write = (html) => {
    if (response.destroyed) return;
    if (state.waiting) {
      state.skipped = true;
      return;
    }
    if (!response.write(html)) {
      state.waiting = true;
      response.once("drain", () => {
        state.waiting = false;
        if (state.skipped) response.write("\n[…]\n");
      });
    }
  };
  return { write, skipped: () => state.skipped };
};

/** LAY-R6: a change in the user's state folder, or why not while it has no place of its own. */
const changeState = (server, change) => {
  const refusal = userStateRefusal(server.config);
  return refusal ? { ok: false, why: refusal } : change();
};

/**
 * RMT-R8: what one form of a paired device leaves in the log of remote acts: start before its command starts, end with its
 * result, or alone when nothing starts. An end that can't be written is only said in the server's own log.
 */
const actLog = (server, { name: device, login }, { what, project }) => {
  const id = randomBytes(8).toString("hex");
  const write = (result) => changeState(server, () => appendAct(server.uiFolder, { id, time: new Date().toISOString(), device, login, what, project, result }));
  const end = (result) => {
    const written = write(result);
    if (!written.ok) server.complain(`nbs ui: an act's result is not in the log of remote acts (${what}: ${result}): ${written.why}`);
  };
  return { id, start: () => write(null), end };
};
/** The local page's forms leave nothing in the log of remote acts. */
const NOT_LOGGED = { id: undefined, start: () => ({ ok: true }), end: () => {} };

/** A form that starts nothing: its page, and why in the log of remote acts. */
const refuseForm = ({ log }, why, status, page, response) => {
  log.end(`not started: ${why}`);
  return send(response, status, page);
};
const busyWith = ({ label }) => `another command is running (${label})`;

/**
 * UI-R4, UI-R5, UI-R9, UI-R10: one action: its output streamed into the page and written to its run file. A browser
 * that leaves only stops the page; the command goes on and its file is completed.
 * @param {{formToken: import("./ui.mjs").FormToken, log: ReturnType<typeof actLog>}} sender what the answer's forms
 *   carry, and where the act is logged (RMT-R8)
 * @param {string} [realToken] the one-time token of the offer this real run was started by (UI-R7)
 */
const run = async (server, action, sender, response, realToken) => {
  const { formToken, log } = sender;
  const started = new Date();
  const startedText = started.toISOString().replace(/\.\d+Z$/, "Z");
  // LAY-R6, LAY-R4: the run file goes in the instance folder's state/, which install-host makes, never this server.
  // RMT-Q8: the service starts a command only from merged code.
  const refused = userStateRefusal(server.config) ?? server.refuseRun?.() ?? null;
  if (refused) return refuseForm(sender, refused, 409, refusalPage(409, refused), response);
  try {
    mkdirSync(server.runs, { recursive: true, mode: 0o700 });
  } catch (error) {
    const why = "the folder of the run files can't be made";
    server.complain(`nbs ui: ${action.label} was not started, ${why}: ${error.message}`);
    return refuseForm(sender, why, 500, refusalPage(500, `${why}: nothing was started`), response);
  }
  const claim = claimMarker(server, action, startedText, log.id);
  if (!claim.ok) {
    const busy = admitRun(claim.running);
    return refuseForm(sender, busyWith(claim.running), busy.status, busy.page, response);
  }
  // UI-R7, RMT-D25: only now: a real run refused above keeps its offer.
  server.pending = new Map([...server.pending].filter(([token]) => token !== realToken));
  // RMT-R8: no act without its first line.
  const logged = log.start();
  if (!logged.ok) {
    releaseRun(server);
    server.complain(`nbs ui: ${action.label} was not started, the log of remote acts can't be written: ${logged.why}`);
    return send(response, 500, refusalPage(500, "the log of remote acts can't be written: nothing was started"));
  }
  // UI-R7, PRV-D10: a real run that starts ends every other offer, whether a dry run offered it or not.
  if (!action.dryRun) server.pending = new Map();
  server.running = { label: action.label, started: startedText, stop: null, act: log.id };
  let result = null;
  try {
    let fileError = null;
    const file = createWriteStream(`${server.runs}/${runFileName(started, action)}`, { flags: "wx", mode: 0o600 });
    file.on("error", (error) => {
      fileError = error.message;
      server.complain(`nbs ui: cannot write the run file: ${error.message}`);
    });
    const page = pageWriter(response);
    file.write(`${action.label}\nstarted ${server.running.started}\n\n`);
    // The command starts (and its marker is written, UI-D10) before the page's headers go out; its output comes later.
    const ended = runChild({
      command: process.execPath,
      // RMT-D13: through the relay, so that the command outlives this server.
      args: [RELAY, process.execPath, action.script === "prune" ? server.pruneScript : server.nbsScript, ...action.args],
      timeoutMs: RUN_TIMEOUT_MINUTES * 60 * 1000,
      onStart: (stop, pgid) => {
        server.running.stop = stop;
        // UI-D10: the marker names the command's group as it starts; a server killed meanwhile leaves it behind.
        if (claim.marker) recordGroup(server, claim.marker, pgid);
      },
      onOutput: (text) => {
        file.write(text);
        page.write(runPageChunk(text));
      },
    });
    response.writeHead(200, { ...SECURITY_HEADERS, "Content-Type": "text/html; charset=utf-8" });
    page.write(pageFor(response, runPageStart(action)));
    result = await ended;
    // Before the run is released: until then the act is shown as running.
    log.end(runOutcome(result));
    file.end(`\n${action.script ?? "nbs"} ${runOutcome(result)}.\n`);
    // The file is complete before the page says the run ended.
    await finished(file).catch(() => {});
    // UI-F19: the end goes out whatever the browser's pace: it is small, and holds the exit status.
    const offer = offerFor(server, action, result, formToken);
    // Nothing runs any more once the page says so.
    releaseRun(server);
    // PRV-R7: after a review prepare (always real, PRV-D10), the reports it wrote, whatever its exit status (one project may fail alone).
    // Exit 75: refused, another prepare runs (PRV-D6); what it writes meanwhile is not this run's.
    const links = isPrepare(action) && result.status !== PREPARE_BUSY ? reportLinksHtml(reportsSince(reportEntries(server), started.getTime())) : "";
    if (!response.destroyed) response.end(runPageEnd({ ...result, ...(fileError ? { fileError } : {}), pageSkipped: page.skipped() }, offer, action.script ?? "nbs", links));
  } finally {
    if (!result) log.end("result unknown: the interface failed, its own log says why");
    releaseRun(server);
    server.afterRun?.();
  }
};

const runRequest = async (server, request, response) => {
  const body = await readBody(request);
  if (body === null) {
    if (request.destroyed) return undefined;
    send(response, 413, refusalPage(413), { Connection: "close" });
    return response.once("finish", () => request.destroy());
  }
  const fields = parseForm(body) ?? {};
  const refusal = checkPost({ headers: request.headers, token: fields.token, formToken: server.formToken, port: server.port });
  if (refusal) return send(response, 403, refusalPage(403, refusal));
  return runForm(server, fields, { formToken: server.formToken, log: NOT_LOGGED }, response);
};

/** What names a form's action, its project and its host (uiAction). */
const actionContext = ({ config }) => ({ projects: config.projects, hostName: config.hostName });

/** UI-R7, UI-R9: what a form asks, once its sender and its token are checked; sender: see run. */
const runForm = (server, fields, sender, response) => {
  const running = currentRun(server);
  // UI-R7: the real run of a dry run only through the token that run's page carried, used up as it starts (kept when refused).
  if (fields.real !== undefined) {
    const started = startReal(server.pending, running, fields.real, { now: Date.now(), hostName: server.config.hostName });
    if (!started.ok) return refuseForm(sender, started.error ?? busyWith(running), started.status, started.page ?? refusalPage(started.status, started.error), response);
    return run(server, started.action, sender, response, fields.real);
  }
  const admitted = admitRun(running);
  if (!admitted.ok) return refuseForm(sender, busyWith(running), admitted.status, admitted.page, response);
  const action = uiAction(fields, actionContext(server));
  if (!action.ok) return refuseForm(sender, action.error, 400, refusalPage(400, action.error), response);
  return run(server, action, sender, response);
};

const isPrepare = (action) => action.action === "review-prepare" || action.action === "review-prepare-all";

// PRV-R7: the reports of the declared projects, with when each was last written; a folder that can't be read has none.
const reportEntries = (server) =>
  server.config.projects.flatMap(({ name: project }) => {
    const dir = join(server.reports, project);
    const names = quietly(() => readdirSync(dir)) ?? [];
    return names.flatMap((name) => {
      const stat = quietly(() => lstatSync(join(dir, name)));
      return stat?.isFile() ? [{ project, name, mtimeMs: stat.mtimeMs }] : [];
    });
  });

// PRV-R7: a report, as plain text (nothing in it runs in the page); only a declared project's report file, never a link.
const REPORT_MAX_BYTES = 4 * 1024 * 1024;
const showReport = (server, path, response) => {
  const wanted = reportRequest(path, server.config.projects);
  const text = wanted ? readPlainFile(join(server.reports, wanted.project, wanted.name), REPORT_MAX_BYTES) : null;
  if (text === null) return send(response, 404, refusalPage(404));
  // Review of PRV-S3: a report that exists but can't be read (permissions, over the limit) is said, never "not found".
  if (text === undefined) return send(response, 500, refusalPage(500, `this report can't be read (no permission, or over ${REPORT_MAX_BYTES / 1024 / 1024} MiB)`));
  response.writeHead(200, { ...SECURITY_HEADERS, "Content-Type": "text/plain; charset=utf-8" });
  return response.end(text);
};

const showRun = (server, name, response) => {
  if (!RUN_FILE.test(name) || !existsSync(`${server.runs}/${name}`)) return send(response, 404, refusalPage(404));
  response.writeHead(200, { ...SECURITY_HEADERS, "Content-Type": "text/plain; charset=utf-8" });
  return response.end(readFileSync(`${server.runs}/${name}`));
};

// RMT-R11, RMT-D8: a static file, or 404. Its address changes with its content, so the browser may keep it for good.
const STATIC_CACHE = "private, max-age=31536000, immutable";
const sendStatic = (file, response) => send(response, 200, file.content, { "Content-Type": file.type, "Cache-Control": STATIC_CACHE });
const showStatic = (path, response) => {
  const file = staticFileAt(path);
  return file ? sendStatic(file, response) : send(response, 404, refusalPage(404));
};

/** RMT-R8: writes a line of the refusals' file. Any caller can cause one: that it can't be written is said once a minute at most. */
const writeRefusal = (server, line) => {
  const written = changeState(server, () => appendRefusal(server.uiFolder, { time: new Date().toISOString(), ...line }));
  if (!written.ok) complainOnceAMinute(server, "refusals", `nbs ui: a refused form is not in the log of refusals: ${written.why}`);
};
/** RMT-R8: one line for the refusals counted since the last, if any. */
const writeRefusalCount = (server) => {
  const count = server.refusalsToCount;
  server.refusalsToCount = 0;
  if (count > 0) writeRefusal(server, { count });
};
const COUNT_REFUSALS_MS = 60 * 1000;
/** RMT-R8: a refused form, with a line of its own under an allowed login, ten a minute at most, or counted with the others. */
const logRefusal = (server, path, { login, device }) => {
  const own = login === undefined ? null : withOwnLine(server.ownLineTimes, performance.now());
  if (own) {
    server.ownLineTimes = own;
    return writeRefusal(server, { login, device: device?.name ?? null, route: routeForLog(path) });
  }
  if (server.refusalsToCount === 0) setTimeout(() => writeRefusalCount(server), COUNT_REFUSALS_MS).unref();
  server.refusalsToCount += 1;
};

// RMT-D12: on the remote name every refusal is this one, whatever was wrong. The connection ends with it, always: a
// body left unread is never waited for.
const refuseRemote = (server, caller, path, request, response) => {
  if (request.method === "POST") logRefusal(server, path, caller);
  return send(response, 403, "", { Connection: "close" });
};

// RMT-R5: a code typed on the pair page: the right one gives the device its cookie. The reason of a refusal is for the
// log only, and never holds what was typed.
const pairRequest = async (server, caller, path, request, response) => {
  const body = await readBody(request);
  const code = parseForm(body ?? "")?.code ?? "";
  const { login } = caller;
  // RMT-R8: written before the device is stored: no device without its line.
  const record = ({ name, rights }, now) =>
    appendAct(server.uiFolder, { id: randomBytes(8).toString("hex"), time: now.toISOString(), device: name, login, what: "pair", project: null, result: rights === "actions" ? "paired, to read and act" : "paired, to read" });
  const paired = body === null
    ? { ok: false, why: "the form is too long, or was cut off" }
    : await changeState(server, () => pairDevice(server.uiFolder, { code, login }, () => new Date(), record));
  if (paired.ok) return send(response, 303, "", { Location: "/", "Set-Cookie": deviceCookie(paired.secret) });
  // By reason: each wrong try is said, a caller that asks again and again is not.
  complainOnceAMinute(server, `pair: ${paired.why}`, `nbs ui: a device was not paired: ${paired.why}`);
  return refuseRemote(server, caller, path, request, response);
};

const LOG_AGAIN_MS = 60 * 1000;
/** A line about what any caller can make happen again and again: one a minute at most for each `what`. */
const complainOnceAMinute = (server, what, line) => {
  const now = Date.now();
  const age = now - (server.complained.get(what) ?? -Infinity);
  // Below zero: the clock was set back.
  if (age >= 0 && age < LOG_AGAIN_MS) return;
  server.complained.set(what, now);
  server.complain(line);
};

/**
 * RMT-R4: what this request may get, with the devices read from their store at each request of the remote name.
 * RMT-R6: the ones not seen for 90 days are no devices any more, for any path; `unseen` are those still in the store.
 * `caller`: who sent it, on the remote name.
 */
const accessOf = (server, path, request) => {
  const remote = server.config.ui?.remote;
  const stored = isRemoteHost(request.headers.host, remote) ? readStore(server.uiFolder) : null;
  if (stored && !stored.ok) complainOnceAMinute(server, "store", `nbs ui: no device can be recognized: ${stored.why}`);
  const inStore = stored?.ok ? stored.store.devices : [];
  const paired = stored?.ok ? withoutUnseen(stored.store, new Date()).devices : [];
  const devices = stored && !stored.ok ? null : paired;
  const sent = { remote, headers: request.headers, peer: request.socket.remoteAddress, devices };
  const access = classifyRequest({ ...sent, port: server.port, method: request.method, path, locks: server.locks, now: performance.now() });
  return { access, caller: stored ? callerOf(sent) : {}, unseen: inStore.filter((device) => !paired.includes(device)) };
};

/** RMT-R6: removes from the store the devices it still holds after 90 days unseen; when it can't, the next request tries again. */
const cleanStore = async (server, unseen) => {
  const removed = await changeState(server, () => removeUnseen(server.uiFolder, () => new Date()));
  const names = unseen.map(({ name }) => JSON.stringify(name)).join(", ");
  if (removed.ok) server.complain(`nbs ui: removed ${names}: not seen for ${DEVICE_DAYS} days`);
  else complainOnceAMinute(server, "unseen", `nbs ui: ${names}, not seen for ${DEVICE_DAYS} days, was not removed (it is refused all the same): ${removed.why}`);
};

/** RMT-R12: one more unknown device cookie under this login. Timed by performance.now(): a lock must not follow the host's clock. */
const noteUnknownDevice = (server, login) => {
  const now = performance.now();
  // Locked since this request was classified: route may have waited in between.
  if (isLocked(server.locks, login, now)) return;
  server.locks = countUnknownDevice(server.locks, login, now);
  if (isLocked(server.locks, login, now)) server.complain(`nbs ui: ${login} is locked for ten minutes after ten unknown device cookies within a minute; its paired devices still work`);
};

/** RMT-R6, RMT-Q3: at most once a minute, writes that the device was seen and sends its cookie again, for 90 more days. */
const renewDevice = async (server, device, request, response) => {
  const now = new Date();
  if (!isSeenDue(device, now)) return;
  const seen = await changeState(server, () => recordSeen(server.uiFolder, device.id, now));
  if (seen.ok) response.setHeader("Set-Cookie", deviceCookie(cookieValue(request.headers.cookie, DEVICE_COOKIE)));
  else complainOnceAMinute(server, "seen", `nbs ui: a device's last-seen time was not written: ${seen.why}`);
};

/** RMT-R7: a form sent by a paired device. Past its checks it gets what the local page gets, the reason of a refusal included. */
const runFromDevice = async (server, path, request, response) => {
  const body = await readBody(request);
  // RMT-R6: read again: the device may have been removed while it was sending its form.
  const { access, caller } = accessOf(server, path, request);
  const fields = parseForm(body ?? "") ?? {};
  if (body === null || access.kind !== "action" || !isDeviceForm(server.formKey, access.device.id, fields)) return refuseRemote(server, caller, path, request, response);
  await renewDevice(server, access.device, request, response);
  const log = actLog(server, access.device, whatIsAsked(server.pending, fields, actionContext(server)));
  return runForm(server, fields, { formToken: deviceFormTokens(server.formKey, access.device.id), log }, response);
};

/** RMT-R4: a request on the remote name, by what classifyRequest said of it. */
const serveRemote = async (server, { access, caller }, path, request, response) => {
  if (access.kind === "pair-page") return send(response, 200, pairPage());
  if (access.kind === "pair") return pairRequest(server, caller, path, request, response);
  if (access.kind === "static") return sendStatic(access.file, response);
  if (access.kind === "refuse") {
    if (access.unknownDeviceOf !== undefined) noteUnknownDevice(server, access.unknownDeviceOf);
    return refuseRemote(server, caller, path, request, response);
  }
  if (access.kind === "action") return runFromDevice(server, path, request, response);
  await renewDevice(server, access.device, request, response);
  if (access.kind === "already-paired") return send(response, 303, "", { Location: "/" });
  return showPage(server, path, access.device.rights === "actions" ? deviceFormTokens(server.formKey, access.device.id) : null, response);
};

/** RMT-R8: the paired devices and what they did; no such page without ui.remote. */
const showDevices = (server, response) => {
  if (!server.config.ui?.remote) return send(response, 404, refusalPage(404));
  const stored = readStore(server.uiFolder);
  return send(
    response,
    200,
    devicesPage({
      devices: stored.ok ? { ok: true, devices: withoutUnseen(stored.store, new Date()).devices } : stored,
      acts: readActs(server.uiFolder),
      refusals: readRefusals(server.uiFolder),
      // Read only: a page a device opens stops no command and removes no marker.
      running: (server.running ?? markedRun(server.runs))?.act,
    }),
  );
};

/** The page at a path of isPagePath, its forms carrying formToken (FormToken, ui.mjs). */
const showPage = (server, path, formToken, response) => {
  if (path.startsWith("/reports/")) return showReport(server, path.slice("/reports/".length), response);
  if (path.startsWith("/runs/")) return showRun(server, path.slice("/runs/".length), response);
  if (path === "/devices") return showDevices(server, response);
  return send(response, 200, renderHome({ ...readFacts(server.config), formToken, runs: keptRuns(server.runs) }));
};

/** UI-R2, UI-R11, UI-R12: one request, checked in that order: host, secret, then the page or the action. */
const route = async (server, request, response) => {
  // RMT-R4: the remote name has its own rules: the launch secret is not even looked at there.
  const path = requestPath(request.url);
  const { access, caller, unseen } = accessOf(server, path, request);
  if (unseen.length > 0) await cleanStore(server, unseen);
  if (access.kind === "misdirected") {
    complainOnceAMinute(server, "host", `nbs ui: a request for another address was refused (421). Its Host: ${hostForLog(request.headers.host)}`);
    return send(response, 421, refusalPage(421));
  }
  if (access.kind !== "local") return serveRemote(server, { access, caller }, path, request, response);
  const session = authorizeRequest({ url: request.url, cookie: request.headers.cookie, secret: server.secret, port: server.port });
  if (session.kind === "refuse") return send(response, session.status, refusalPage(session.status));
  if (session.kind === "login") return send(response, 303, "", { Location: session.location, "Set-Cookie": session.setCookie });
  if (path === null) return send(response, 400, refusalPage(400));
  if (path === "/run") return request.method === "POST" ? runRequest(server, request, response) : send(response, 405, refusalPage(405), { Allow: "POST" });
  const isStatic = path.startsWith("/static/");
  if (!isStatic && !isPagePath(path)) return send(response, 404, refusalPage(404));
  if (request.method !== "GET") return send(response, 405, refusalPage(405), { Allow: "GET" });
  return isStatic ? showStatic(path, response) : showPage(server, path, server.formToken, response);
};

// UI-F2: one failing request answers 500 and is reported in the log (the terminal with --foreground); it never stops the server.
const handle = (server) => async (request, response) => {
  if (isRemoteHost(request.headers.host, server.config.ui?.remote)) remoteAnswers.add(response);
  try {
    await route(server, request, response);
  } catch (error) {
    server.complain(`nbs ui: ${request.method} failed: ${error.stack ?? error.message}`);
    if (!response.headersSent) send(response, 500, refusalPage(500));
    else response.destroy();
  }
};

// UI-R12, UI-F4: the answers Node gives on its own (malformed request, timeout) carry the security headers too.
const answerClientError = (error, socket) => {
  if (!socket.writable) return socket.destroy();
  const status = error.code === "HPE_HEADER_OVERFLOW" ? "431 Request Header Fields Too Large" : "400 Bad Request";
  return socket.end([`HTTP/1.1 ${status}`, ...securityHeaderLines(), "Content-Length: 0", "Connection: close", "", ""].join("\r\n"));
};

/**
 * UI-R1: serves the interface until the process is stopped. Resolves to an exit code when the server can't start.
 * @param {object} config the host's configuration (ops/lib/config.mjs)
 * @param {{port: number, say: (line: string) => void, complain: (line: string) => void, nbsScript?: string, runs?: string,
 *   handleSignals?: boolean, onReady?: (server: import("node:http").Server) => void, portHeld?: () => boolean,
 *   service?: {fd: number, secret: string, refuseRun: () => string|null}}} options nbsScript to onReady for tests:
 *   another script in place of ops/nbs.mjs, another runs folder, no signal handlers, the server once listening;
 *   portHeld: whether the interface's service holds the port; service (RMT-R1): run as that service, on the socket
 *   `fd` (port is then the socket's), with the launch secret already kept in its record, never printed; refuseRun:
 *   why no command may start now, or null
 */
export const serveUi = (config, { port, say, complain, nbsScript = NBS, pruneScript = PRUNE, runs, reports, handleSignals = true, onReady, portHeld, service }) =>
  new Promise((resolve) => {
    // RMT-D8: read before the first request: a missing file stops the start, never a page.
    loadStaticFiles();
    // UI-R6, UI-R9, UI-R10: the server's state: its secrets, the folder of its run files, the command running.
    const state = {
      config,
      port,
      complain,
      secret: service?.secret ?? randomBytes(24).toString("base64url"),
      refuseRun: service?.refuseRun,
      formToken: randomBytes(24).toString("base64url"),
      // RMT-R7: what the tokens of the devices' forms are made with.
      formKey: randomBytes(32),
      // LAY-R6: the run files in the user's state folder (the instance folder's state/ with the split layout).
      runs: runs ?? userStatePaths(config, process.env, homedir()).uiRuns,
      // RMT-R5, RMT-R8: the folder of the store of paired devices, and of the log of what they did.
      uiFolder: userStatePaths(config, process.env, homedir()).ui,
      // PRV-R7: the review reports, where nbs review prepare writes them.
      reports: reports ?? userStatePaths(config, process.env, homedir()).reviews,
      nbsScript,
      pruneScript,
      bootId: readBootId(),
      running: null,
      afterRun: null,
      // UI-R7: the real runs offered, by one-time token.
      pending: new Map(),
      // RMT-R12: the unknown device cookies counted by login, and the logins locked.
      locks: new Map(),
      // RMT-R8: when the latest refusals got a line of their own, and how many more wait for the line that counts them.
      ownLineTimes: [],
      refusalsToCount: 0,
      // When each line of complainOnceAMinute was last printed.
      complained: new Map(),
    };
    const server = createServer(handle(state));
    // UI-D8: Ctrl-C (or SIGTERM) never cuts a command short by surprise: the first waits for the one running to end,
    // a second stops it with its whole process group. The command runs in a session of its own (UI-R4), so it doesn't
    // get the terminal's Ctrl-C itself.
    const stopped = () => {
      writeRefusalCount(state);
      say("nbs ui stopped.");
      process.exit(0);
    };
    const quit = () => {
      if (!state.running) return stopped();
      if (state.afterRun) {
        complain(`nbs ui: stopping ${state.running.label} now.`);
        state.running.stop?.();
        return;
      }
      server.close();
      complain(`nbs ui: waiting for ${state.running.label} to end, then stopping.${service ? "" : " Ctrl-C again stops it now."}`);
      state.afterRun = () => setImmediate(stopped);
    };
    if (handleSignals) {
      process.on("SIGINT", quit);
      process.on("SIGTERM", quit);
      // The terminal closed: nobody can press Ctrl-C again, so the command gets its time to end, as after one Ctrl-C.
      process.on("SIGHUP", quit);
    }
    server.on("clientError", answerClientError);
    server.on("error", (error) => {
      complain(
        error.code === "EADDRINUSE"
          ? portInUse(port, portHeld?.() ?? false)
          : `nbs ui: cannot listen on ${UI_ADDRESS}:${port}: ${error.message}`,
      );
      resolve(1);
    });
    if (service) {
      // RMT-R1: the journal keeps what is printed: the address only.
      server.listen({ fd: service.fd }, () => {
        state.port = server.address().port;
        say(`nbs ui for ${config.hostName}: serving http://${UI_ADDRESS}:${state.port}/ (nbs ui prints the link that opens it)`);
      });
      currentRun(state);
      setInterval(() => currentRun(state), MARKER_CHECK_MS);
      return;
    }
    server.listen(port, UI_ADDRESS, () => {
      say(`nbs ui for ${config.hostName}: open http://${UI_ADDRESS}:${port}/?key=${state.secret}`);
      say("Only this machine can reach it, and only with that address. Ctrl-C stops it.");
      onReady?.(server);
    });
  });
