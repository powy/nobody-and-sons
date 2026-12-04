// Interface V1, pure part (spec docs/specs/UI-review-interface.md): request checks, security headers and the pages.
// The server (ops/lib/ui-server.mjs) reads the facts and sends what these functions return.
import { timingSafeEqual } from "node:crypto";

/** UI-R1, UI-Q3: the port nbs ui listens on unless --port says otherwise. */
export const DEFAULT_UI_PORT = 8738;

/** UI-R11: the cookie holding the launch secret. */
const SESSION_COOKIE = "nbs_ui";

/** UI-R12: sent with every response: no framing (clickjacking), no caching of pages holding tokens, no referrer. */
export const SECURITY_HEADERS = {
  "X-Frame-Options": "DENY",
  "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'",
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
};

const HTML_ESCAPES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

/** UI-R3: text made safe for HTML, in content and in quoted attributes. */
export const escapeHtml = (text) => String(text).replace(/[&<>"']/g, (char) => HTML_ESCAPES[char]);

/** UI-R2: whether a request's Host header names this server on the local machine (no DNS rebinding). */
export const hostAllowed = (host, port) => host === `127.0.0.1:${port}` || host === `localhost:${port}`;

/** UI-R3: the branches of a bare repo from `git for-each-ref --format=%(refname) refs/heads/`, main left out. */
export const parseBareBranches = (stdout) =>
  stdout
    .split("\n")
    .filter(Boolean)
    .map((ref) => ref.replace(/^refs\/heads\//, ""))
    .filter((name) => name !== "main");

const sameSecret = (given, secret) => {
  if (typeof given !== "string") return false;
  const a = Buffer.from(given);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
};

const cookieValue = (header, name) =>
  (header ?? "")
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${name}=`))
    ?.slice(name.length + 1);

/**
 * UI-R11: what to do with a request, from its URL, its Cookie header and the launch secret (pure).
 * @returns {{kind: "ok"} | {kind: "login", location: string, setCookie: string} | {kind: "refuse", status: number}}
 */
export const authorizeRequest = ({ url, cookie, secret }) => {
  if (sameSecret(cookieValue(cookie, SESSION_COOKIE), secret)) return { kind: "ok" };
  const key = new URL(url, "http://localhost").searchParams.get("key");
  if (sameSecret(key, secret)) return { kind: "login", location: "/", setCookie: `${SESSION_COOKIE}=${secret}; HttpOnly; SameSite=Strict; Path=/` };
  return { kind: "refuse", status: 401 };
};

const GIB_IN_KIB = 1024 * 1024;
const gib = (kib) => `${(kib / GIB_IN_KIB).toFixed(1)} GiB`;

const page = (title, body) =>
  [
    "<!DOCTYPE html>",
    '<html lang="en"><head><meta charset="utf-8">',
    `<title>${escapeHtml(title)}</title>`,
    "<style>body{font-family:sans-serif;margin:2em;max-width:60em}table{border-collapse:collapse}td,th{border:1px solid #ccc;padding:.3em .6em;text-align:left;vertical-align:top}.problem{color:#a00}</style>",
    `</head><body>${body}</body></html>`,
  ].join("\n");

const problem = (text) => `<span class="problem">${escapeHtml(text)}</span>`;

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

/**
 * UI-R3: the home page, from what the host read (pure). Read-only in UI-S1.
 * @param {{hostName: string, memAvailableKiB: number|null, factory: {baseImage: boolean|null, poolError?: string},
 *   projects: Array<{name: string, github: string, memoryGiB: number, domainState: string|null, domainError?: string,
 *   branches: string[]|null, branchesError?: string}>}} facts
 */
export const renderHome = (facts) => {
  const memory = facts.memAvailableKiB === null ? problem("unknown (/proc/meminfo cannot be read)") : `${gib(facts.memAvailableKiB)} available`;
  const rows = facts.projects.map(
    (project) =>
      `<tr><td>${escapeHtml(project.name)}</td><td>${escapeHtml(project.github)}</td><td>${vmCell(project)}</td><td>${escapeHtml(project.memoryGiB)} GiB</td><td>${branchesCell(project)}</td></tr>`,
  );
  const projects = rows.length
    ? `<table><tr><th>Project</th><th>GitHub</th><th>VM</th><th>VM memory</th><th>Branches waiting on the host</th></tr>${rows.join("")}</table>`
    : `<p>No project declared. Add one to <code>config/hosts/${escapeHtml(facts.hostName)}.json</code> (<code>nbs project init &lt;owner/repo&gt;</code> prints the lines).</p>`;
  return page(
    `nbs: ${facts.hostName}`,
    [
      `<h1>nbs on ${escapeHtml(facts.hostName)}</h1>`,
      `<p>Factory: ${baseImageLine(facts.factory)}. Host memory: ${memory}.</p>`,
      "<h2>Projects</h2>",
      projects,
      "<p>Read when this page was loaded. Reload to read again.</p>",
    ].join("\n"),
  );
};

/** UI-R2, UI-R11: the short pages of a refused request. */
export const refusalPage = (status) =>
  page(
    "nbs: refused",
    status === 401
      ? "<h1>Open the address nbs ui printed</h1><p>This server answers only the browser that opened the address with its key, printed in the terminal where <code>nbs ui</code> runs.</p>"
      : `<h1>Refused (${escapeHtml(status)})</h1>`,
  );
