// Interface V1, pure part (spec docs/specs/UI-review-interface.md): request checks, security headers and the pages.
// The server (ops/lib/ui-server.mjs) reads the facts and sends what these functions return. Pure but for the addresses
// of the static files in each page, read once from ops/static/ (RMT-D18).
import { timingSafeEqual } from "node:crypto";
import { ago, diskWarnings, DISKS_STALE_HOURS, FUTURE_HOURS, gibOfBytes, HOUR_MS } from "./disk-warning.mjs";
import { iconAddress, manifestAddress, stylesheetAddress, THEME_COLORS } from "./ui-static.ts";

/** UI-R1, UI-Q3, RMT-Q7: the port of the interface's service, and of nbs ui --foreground unless --port says otherwise. */
export const DEFAULT_UI_PORT = 8738;

/**
 * UI-R1, UI-D7, RMT-R11: the loopback address the interface listens on, the only one. Browsers share cookies between all ports of one host,
 * so on 127.0.0.1 the launch secret would reach every local server the browser visits (a project's dev server, another
 * account's listener). Linux routes all of 127.0.0.0/8 to the loopback interface, so this address needs no setup.
 */
export const UI_ADDRESS = "127.8.7.38";

/** UI-R11: the cookie holding the launch secret, one per port so two servers never overwrite each other's. */
const sessionCookie = (port) => `nbs_ui_${port}`;

/**
 * UI-R12: sent with every response: no framing (clickjacking), no caching of pages holding tokens, no referrer. The
 * static files alone replace the Cache-Control (RMT-D8).
 */
export const SECURITY_HEADERS = {
  "X-Frame-Options": "DENY",
  "Content-Security-Policy": "default-src 'none'; style-src 'self'; img-src 'self'; manifest-src 'self'; form-action 'self'; frame-ancestors 'none'",
  "Cache-Control": "no-store",
  // UI-F10: not no-referrer: under it a browser sends its forms' POSTs with Origin: null, and UI-R6 refuses them.
  "Referrer-Policy": "same-origin",
  "X-Content-Type-Options": "nosniff",
};

/** UI-R12: the security headers as raw header lines, for the answers Node gives before the handler (clientError). */
export const securityHeaderLines = () => Object.entries(SECURITY_HEADERS).map(([name, value]) => `${name}: ${value}`);

const HTML_ESCAPES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

/** UI-R3: text made safe for HTML, in content and in quoted attributes. */
export const escapeHtml = (text) => String(text).replace(/[&<>"']/g, (char) => HTML_ESCAPES[char]);

/** UI-R2: whether a request's Host header names this server, on its own loopback address (no DNS rebinding). */
export const hostAllowed = (host, port) => host === `${UI_ADDRESS}:${port}`;

/** The path of a request target, or null when it can't be parsed (a local client may send anything). */
export const requestPath = (url) => {
  try {
    return new URL(url, `http://${UI_ADDRESS}`).pathname;
  } catch {
    return null;
  }
};

/** Whether a path is one of the pages that only show something: the home page, the devices, a run, a report (RMT-R8, UI-R10, PRV-R7). */
export const isPagePath = (path) => path === "/" || path === "/devices" || path.startsWith("/runs/") || path.startsWith("/reports/");

/** UI-R3: whether a base image exists, from observeBaseImage: true, false, or null when the pool can't be read. */
export const baseImageExists = (pool) => (pool.noBaseImage === null ? null : !pool.noBaseImage);

/** UI-R3: the branches of a bare repo from `git for-each-ref --format=%(refname) refs/heads/`, main left out. */
export const parseBareBranches = (stdout) =>
  stdout
    .split("\n")
    .filter(Boolean)
    .map((ref) => ref.replace(/^refs\/heads\//, ""))
    .filter((name) => name !== "main");

/** Whether a secret or a token given is the one expected, compared in constant time. */
export const sameSecret = (given, secret) => {
  if (typeof given !== "string") return false;
  const a = Buffer.from(given);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
};

/** The value of a cookie in a Cookie header, or undefined when it isn't there. */
export const cookieValue = (header, name) =>
  (header ?? "")
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${name}=`))
    ?.slice(name.length + 1);

/**
 * UI-R11: what to do with a request, from its URL, its Cookie header, the launch secret and the port (pure).
 * @returns {{kind: "ok"} | {kind: "login", location: string, setCookie: string} | {kind: "refuse", status: number}}
 */
export const authorizeRequest = ({ url, cookie, secret, port }) => {
  if (sameSecret(cookieValue(cookie, sessionCookie(port)), secret)) return { kind: "ok" };
  if (sameSecret(queryKey(url), secret)) return { kind: "login", location: "/", setCookie: `${sessionCookie(port)}=${secret}; HttpOnly; SameSite=Strict; Path=/` };
  return { kind: "refuse", status: 401 };
};

const queryKey = (url) => {
  try {
    return new URL(url, `http://${UI_ADDRESS}`).searchParams.get("key");
  } catch {
    return null;
  }
};

const GIB_IN_KIB = 1024 * 1024;
const gib = (kib) => `${(kib / GIB_IN_KIB).toFixed(1)} GiB`;

/**
 * A page's beginning, up to and including <body>: the run page streams the rest (UI-D2). Pure but for the stylesheet's
 * address, read once with the other static files (RMT-D18): throws when one of them can't be read, as in the installed
 * engine.
 */
export const pageHead = (title) =>
  [
    "<!DOCTYPE html>",
    '<html lang="en"><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<meta name="theme-color" media="(prefers-color-scheme: light)" content="${THEME_COLORS.light}">`,
    `<meta name="theme-color" media="(prefers-color-scheme: dark)" content="${THEME_COLORS.dark}">`,
    `<title>${escapeHtml(title)}</title>`,
    `<link rel="stylesheet" href="${stylesheetAddress()}">`,
    "</head><body>",
  ].join("\n");

const HEAD_END = "</head>";
/**
 * RMT-R10: a page, or its beginning (pageHead), with the links that let a phone install the interface: for the remote
 * name only, since a browser asks for a manifest without the launch cookie. The icon's link keeps the browser from asking
 * for /favicon.ico, which would count as one more request of an unknown device (RMT-R12).
 */
export const withHomeScreenLinks = (html) =>
  // The first one is the head's own: the title before it is made safe for HTML.
  html.replace(HEAD_END, `<link rel="manifest" href="${manifestAddress()}">\n<link rel="icon" href="${iconAddress()}">\n${HEAD_END}`);

/** A whole page. */
export const page = (title, body) => `${pageHead(title)}${body}</body></html>`;

/**
 * The token the forms of a page carry: the server's one token (UI-R6), a token for each form (a device's, RMT-R7), or
 * null for a browser that can only read.
 * @typedef {string | ((form: import("./ui-device-forms.ts").Form) => string) | null} FormToken
 */
/** The token one form carries. */
export const tokenOfForm = (formToken, form) => (typeof formToken === "function" ? formToken(form) : formToken);

// UI-R4, UI-R6: one button: a POST form to /run carrying the form token. What the click runs, a dry run
// first (UI-R7) or prepare review for real (PRV-D10), is the action's own (ui-actions.mjs): the form never says it.
const actionForm = (formToken, action, label, target) =>
  [
    '<form method="post" action="/run">',
    `<input type="hidden" name="token" value="${escapeHtml(tokenOfForm(formToken, { action, target }))}">`,
    `<input type="hidden" name="action" value="${escapeHtml(action)}">`,
    target === undefined ? "" : `<input type="hidden" name="target" value="${escapeHtml(target)}">`,
    `<button>${escapeHtml(label)}</button>`,
    "</form>",
  ].join("");

const initForm = (formToken) =>
  [
    '<form method="post" action="/run">',
    `<input type="hidden" name="token" value="${escapeHtml(tokenOfForm(formToken, { action: "project-init" }))}">`,
    '<input type="hidden" name="action" value="project-init">',
    '<label>GitHub address <input name="target" placeholder="owner/repo" required></label> ',
    "<button>project init (dry run)</button>",
    "</form>",
  ].join("");

const runsList = (runs) =>
  runs.length
    ? `<ul>${runs.map((name) => `<li><a href="/runs/${escapeHtml(name)}">${escapeHtml(name)}</a></li>`).join("")}</ul>`
    : "<p>None yet.</p>";

/** What went wrong, shown as such; made safe for HTML. */
export const problem = (text) => `<span class="problem">${escapeHtml(text)}</span>`;

/**
 * RMT-R9: a table whose rows ops/static/ui.css shows as cards on a narrow screen. A row's first cell names its card;
 * each other one carries its column's heading, which the hidden heading row no longer shows there. Cells are HTML
 * already made safe.
 */
export const tableOfCards = (headings, rows) => {
  const cell = (html, column) => (column === 0 ? `<td>${html}</td>` : `<td data-label="${escapeHtml(headings[column])}">${html}</td>`);
  return [
    `<table><thead><tr>${headings.map((heading) => `<th>${escapeHtml(heading)}</th>`).join("")}</tr></thead>`,
    `<tbody>${rows.map((cells) => `<tr>${cells.map(cell).join("")}</tr>`).join("")}</tbody></table>`,
  ].join("");
};

const vmCell = (project) => {
  if (project.domainError) return problem(`libvirt can't be read: ${project.domainError}`);
  if (project.domainState === null) return "no VM yet (nbs project init)";
  return escapeHtml(project.domainState);
};

const branchesCell = (project) => {
  if (project.branches === null) return problem(`can't be read: ${project.branchesError ?? "unknown reason"}`);
  if (!project.branches.length) return "none";
  return `<ul>${project.branches.map((branch) => `<li>${escapeHtml(branch)}</li>`).join("")}</ul>`;
};

const baseImageLine = (factory) => {
  if (factory.baseImage === true) return "a base image exists";
  if (factory.baseImage === false) return "no base image yet (nbs factory init)";
  return problem(`the pool can't be read: ${factory.poolError ?? "unknown reason"}`);
};

const parseJson = (text) => {
  try {
    return { value: JSON.parse(text) };
  } catch {
    return { error: "not JSON" };
  }
};
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const isDate = (text) => typeof text === "string" && !Number.isNaN(Date.parse(text));
const isCount = (value) => Number.isSafeInteger(value) && value >= 0;

// PRN-D14: one disk entry as the hourly service writes it; anything else is shown as malformed, never guessed.
const diskEntry = (entry) => {
  if (!isObject(entry)) return { what: "?", error: "malformed entry" };
  const what = typeof entry.what === "string" ? entry.what : "?";
  const where = typeof entry.path === "string" ? { path: entry.path } : typeof entry.pool === "string" ? { pool: entry.pool } : null;
  if (where && typeof entry.error === "string") return { what, ...where, error: entry.error };
  if (where && [entry.totalBytes, entry.usedBytes, entry.freeBytes].every(isCount)) return { what, ...where, totalBytes: entry.totalBytes, usedBytes: entry.usedBytes, freeBytes: entry.freeBytes };
  return { what, ...(where ?? {}), error: "malformed entry" };
};

/** PRN-R9: the hourly service's disks.json (PRN-R8, PRN-D14), or why it isn't one. */
export const parseDisksRecord = (text) => {
  const parsed = parseJson(text);
  if (parsed.error) return parsed;
  const record = parsed.value;
  if (!isObject(record) || !isDate(record.at) || !Array.isArray(record.disks)) return { error: "not a disks record" };
  return { at: record.at, disks: record.disks.map(diskEntry) };
};

/** PRN-R9: prune's last.json (PRN-R7): when, dry or real, failed, and per target what it freed (or would free). */
export const parseLastPrune = (text) => {
  const parsed = parseJson(text);
  if (parsed.error) return parsed;
  const report = parsed.value;
  if (!isObject(report) || !isDate(report.at) || typeof report.dryRun !== "boolean" || !isObject(report.targets)) return { error: "not a prune report" };
  const targets = Object.entries(report.targets).map(([target, result]) => {
    const bytes = isObject(result) ? (report.dryRun ? result.plannedBytes : result.freedBytes) : 0;
    return { target, bytes: isCount(bytes) ? bytes : 0, notPruned: isObject(result) && Array.isArray(result.notPruned) ? result.notPruned.length : 0 };
  });
  // PRN-D15: why a run failed as a whole: refused before any target (the pool's lock), or an error while removing.
  const reason = [report.refused, report.applyError].find((text) => typeof text === "string" && text) ?? null;
  return { at: report.at, dryRun: report.dryRun, failed: Boolean(report.failed), reason, targets };
};

const diskUse = (disk) => {
  if (disk.error !== undefined) return problem(disk.error);
  const use = `${gibOfBytes(disk.usedBytes)} used of ${gibOfBytes(disk.totalBytes)}, ${gibOfBytes(disk.freeBytes)} free`;
  // PRN-D14: libvirt counts its pool at its last refresh, not live.
  return disk.pool === undefined ? use : `${use} (libvirt's figure as of its last pool refresh)`;
};

const disksPart = (disks, now) => {
  if (!disks) return "<p>Disk use: not recorded yet: the hourly service writes it each hour.</p>";
  if (disks.error) return `<p>Disk use: ${problem(disks.error)}</p>`;
  const hours = (now.getTime() - Date.parse(disks.at)) / HOUR_MS;
  const age = `recorded ${ago(disks.at, now)}`;
  // A date ahead of the clock would hide a stopped service (S6 review): said, with the date.
  const when = hours < -FUTURE_HOURS
    ? problem(`recorded in the future (${disks.at}): check the clock`)
    : hours > DISKS_STALE_HOURS ? problem(`${age}: the hourly service may not be running (systemctl status nbs-hourly.timer)`) : escapeHtml(age);
  // PRN-D14: one row per folder, never added up: several may share a filesystem.
  const rows = disks.disks.map((disk) => [escapeHtml(disk.what), escapeHtml(disk.path ?? (disk.pool === undefined ? "" : `libvirt pool ${disk.pool}`)), diskUse(disk)]);
  return `<p>Disk use, ${when} by the hourly service (one row per folder; rows may share a filesystem).</p>${tableOfCards(["What", "Where", "Use"], rows)}`;
};

// HRLY-D12: the disk warnings at the top of the page, seen without scrolling; the Disks section keeps the details.
const diskWarningPart = (disks, now) => {
  const warnings = diskWarnings(disks, now);
  return warnings.length ? `<ul>${warnings.map((warning) => `<li>${problem(warning)}</li>`).join("")}</ul>` : "";
};

const prunePart = (last, now) => {
  if (!last) return "<p>No prune yet.</p>";
  if (last.error) return `<p>Last prune: ${problem(last.error)}</p>`;
  const kind = last.dryRun ? "dry run" : "real";
  // PRN-D15: a failed run never looks clean: its reason, else a pointer to its run.
  const failed = last.failed ? ` ${problem(last.reason ? `failed: ${last.reason}` : "failed: some targets were not pruned, see its run")}` : "";
  const target = (each) =>
    `<li>${escapeHtml(last.dryRun ? `${each.target}: would free ${gibOfBytes(each.bytes)}` : `${each.target}: ${gibOfBytes(each.bytes)} freed`)}${each.notPruned > 0 ? ` ${problem("not pruned: see its run")}` : ""}</li>`;
  return `<p>Last prune: ${escapeHtml(`${last.at} (${ago(last.at, now)}), ${kind}`)}${failed}</p><ul>${last.targets.map(target).join("")}</ul>`;
};

/**
 * UI-R3, UI-R4: the home page, from what the host read, with its buttons (pure but for pageHead's read).
 * @param {{hostName: string, memAvailableKiB: number|null, factory: {baseImage: boolean|null, poolError?: string},
 *   projects: Array<{name: string, github: string, memoryGiB: number, domainState: string|null, domainError?: string,
 *   branches: string[]|null, branchesError?: string}>, formToken: FormToken, runs?: string[], remoteAccess?: boolean}} facts
 *   formToken: null for a browser that can only read (RMT-D22): no form, and nothing said of one; remoteAccess: whether
 *   the host's file has ui.remote, so that there is a page /devices (RMT-R8)
 */
export const renderHome = (facts) => {
  const readOnly = facts.formToken === null;
  const unlessReadOnly = (html) => (readOnly ? "" : html);
  const actions = (name) =>
    [["start", "start"], ["stop", "stop"], ["project-update", "project update"], ["review-prepare", "prepare review"]].map(([action, label]) => actionForm(facts.formToken, action, label, name)).join(" ");
  const memory = facts.memAvailableKiB === null ? problem("unknown (/proc/meminfo cannot be read)") : `${gib(facts.memAvailableKiB)} available`;
  const rows = facts.projects.map((project) => [
    escapeHtml(project.name),
    escapeHtml(project.github),
    vmCell(project),
    `${escapeHtml(project.memoryGiB)} GiB`,
    branchesCell(project),
    ...(readOnly ? [] : [actions(project.name)]),
  ]);
  const projects = rows.length
    ? tableOfCards(["Project", "GitHub", "VM", "VM memory", "Branches waiting on the host", ...(readOnly ? [] : ["Commands"])], rows)
    : `<p>No project declared. Add one to <code>config/hosts/${escapeHtml(facts.hostName)}.json</code> (<code>nbs project init &lt;owner/repo&gt;</code> prints the lines).</p>`;
  return page(
    `nbs: ${facts.hostName}`,
    [
      `<h1>nbs on ${escapeHtml(facts.hostName)}</h1>`,
      diskWarningPart(facts.disks, facts.now ?? new Date()),
      `<p>Factory: ${baseImageLine(facts.factory)}. Host memory: ${memory}.${unlessReadOnly(` ${actionForm(facts.formToken, "factory-update", "factory update")}`)}</p>`,
      "<h2>Projects</h2>",
      projects,
      // PRV-R7: one report per project, after one hourly pass.
      facts.projects.length ? unlessReadOnly(`<p>${actionForm(facts.formToken, "review-prepare-all", "prepare review of every project")}</p>`) : "",
      unlessReadOnly(`<p>New project: ${initForm(facts.formToken)}</p>`),
      `<p>Read when this page was loaded. Reload to read again.${unlessReadOnly(" Prepare review runs at once: it copies the logs and writes the reports. Every other button shows its command's dry run first: nothing is changed.")}</p>`,
      "<h2>Disks</h2>",
      disksPart(facts.disks, facts.now ?? new Date()),
      prunePart(facts.lastPrune, facts.now ?? new Date()),
      unlessReadOnly(`<p>${actionForm(facts.formToken, "prune", "prune (dry run)")} removes what the keep rules allow, after its dry run.</p>`),
      "<h2>Last runs</h2>",
      runsList(facts.runs ?? []),
      facts.remoteAccess ? '<p><a href="/devices">Paired devices and what they did</a></p>' : "",
    ].join("\n"),
  );
};

const REFUSALS = { 403: "Refused", 413: "Request too long", 400: "Bad request", 404: "Not found", 405: "Method not allowed here", 421: "Refused: this server answers only its own address", 500: "Internal error: the reason is in the log (journalctl --user -u nbs-ui), or in the terminal of nbs ui --foreground" };

/** UI-R2, UI-R6, UI-R11: the short pages of a refused request, with the reason when there is one. */
export const refusalPage = (status, reason) =>
  page(
    "nbs: refused",
    status === 401
      ? "<h1>Open the address nbs ui printed</h1><p>This server answers only the browser that opened the address with its key, printed by <code>nbs ui</code> on this host. The key changes each time the interface starts.</p>"
      : `<h1>${escapeHtml(REFUSALS[status] ?? `Refused (${status})`)}</h1>${reason ? `<p>${escapeHtml(reason)}. <a href="/">Back</a></p>` : ""}`,
  );
