// Interface V1, imperative part (spec docs/specs/UI-review-interface.md): reads the host's facts and serves the pages
// built by ops/lib/ui.mjs, and runs the nbs commands the page asks for (ops/lib/ui-actions.mjs). Runs as the user,
// never as root; listens on its own loopback address only (UI-R1, UI-D7).
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createWriteStream, existsSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { createServer } from "node:http";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import { quietly } from "./host.mjs";
import { projectPaths } from "./layout.mjs";
import { observeBaseImage, observeDomain } from "./nbs-vm.mjs";
import { parseMemAvailableKiB } from "./nbs-vm-plan.mjs";
import { FORM_MAX_LENGTH, RUN_FILE, admitRun, checkPost, latestRuns, parseForm, runFileName, runPageChunk, runPageEnd, runPageStart, runsDir, uiAction } from "./ui-actions.mjs";
import {
  SECURITY_HEADERS,
  UI_ADDRESS,
  authorizeRequest,
  baseImageExists,
  hostAllowed,
  parseBareBranches,
  refusalPage,
  renderHome,
  requestPath,
  securityHeaderLines,
} from "./ui.mjs";
import { vmName } from "./vm-content.mjs";

// UI-R3: the branches in the project's bare repo, read as the user (group factory). The repo belongs to factory, so
// git is told this one folder is trusted; nothing is written.
const readBareBranches = (bareRepo) => {
  const result = spawnSync("git", ["-c", `safe.directory=${bareRepo}`, `--git-dir=${bareRepo}`, "for-each-ref", "--format=%(refname)", "refs/heads/"], { encoding: "utf8", timeout: 10000 });
  if (result.status === 0) return { branches: parseBareBranches(result.stdout) };
  const reason = (result.stderr || result.error?.message || `git exited with ${result.status}`).trim().split("\n").at(-1);
  return { branches: null, branchesError: reason };
};

const NBS = fileURLToPath(new URL("../nbs.mjs", import.meta.url));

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
      ...readBareBranches(projectPaths(config.root, project.name).bareRepo),
    })),
  };
};

const send = (response, status, body, extraHeaders = {}) => {
  response.writeHead(status, { ...SECURITY_HEADERS, "Content-Type": "text/html; charset=utf-8", ...extraHeaders });
  response.end(body);
};

/**
 * UI-R4: runs a command with stdin closed and no terminal, passing its output (stdout and stderr, as text) on as it
 * comes. Resolves when it has ended, with its exit status or the signal that stopped it.
 */
export const runChild = ({ command, args, onOutput }) =>
  new Promise((resolve) => {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"] });
    for (const stream of [child.stdout, child.stderr]) {
      stream.setEncoding("utf8");
      stream.on("data", onOutput);
    }
    child.on("error", (error) => {
      onOutput(`\ncannot run ${command}: ${error.message}\n`);
      resolve({ status: null, signal: null });
    });
    child.on("close", (status, signal) => resolve({ status, signal }));
  });

/** UI-R6: a form body, read up to its limit; null when longer (the request is then answered 413). */
const readBody = (request) =>
  new Promise((resolve) => {
    let body = "";
    request.setEncoding("utf8");
    request.on("data", (chunk) => {
      body += chunk;
      if (body.length > FORM_MAX_LENGTH) {
        request.pause();
        resolve(null);
      }
    });
    request.on("end", () => resolve(body));
  });

/**
 * UI-R4, UI-R5, UI-R9, UI-R10: one action: its output streamed into the page and written to its run file. A browser
 * that leaves only stops the page; the command goes on and its file is completed.
 */
const run = async (server, action, response) => {
  const started = new Date();
  server.running = { label: action.label, started: started.toISOString().replace(/\.\d+Z$/, "Z") };
  try {
    mkdirSync(server.runs, { recursive: true, mode: 0o700 });
    const file = createWriteStream(`${server.runs}/${runFileName(started, action)}`, { flags: "wx", mode: 0o600 });
    file.on("error", (error) => server.complain(`nbs ui: cannot write the run file: ${error.message}`));
    const toPage = (text) => {
      if (!response.destroyed) response.write(text);
    };
    response.writeHead(200, { ...SECURITY_HEADERS, "Content-Type": "text/html; charset=utf-8" });
    toPage(runPageStart(action));
    file.write(`${action.label}\nstarted ${server.running.started}\n\n`);
    const result = await runChild({
      command: process.execPath,
      args: [NBS, ...action.args],
      onOutput: (text) => {
        file.write(text);
        toPage(runPageChunk(text));
      },
    });
    file.end(`\nnbs ${result.status === null ? `stopped by ${result.signal ?? "an error"}` : `exited with ${result.status}`}.\n`);
    toPage(runPageEnd({ ...result, dryRun: action.dryRun }));
    if (!response.destroyed) response.end();
  } finally {
    server.running = null;
  }
};

const runRequest = async (server, request, response) => {
  const body = await readBody(request);
  if (body === null) return send(response, 413, refusalPage(413));
  const fields = parseForm(body) ?? {};
  const refusal = checkPost({ headers: request.headers, token: fields.token, formToken: server.formToken, port: server.port });
  if (refusal) return send(response, 403, refusalPage(403, refusal));
  const action = uiAction(fields, { projects: server.config.projects, hostName: server.config.hostName });
  if (!action.ok) return send(response, 400, refusalPage(400, action.error));
  const admitted = admitRun(server.running);
  if (!admitted.ok) return send(response, admitted.status, admitted.page);
  return run(server, action, response);
};

const showRun = (server, name, response) => {
  if (!RUN_FILE.test(name) || !existsSync(`${server.runs}/${name}`)) return send(response, 404, refusalPage(404));
  response.writeHead(200, { ...SECURITY_HEADERS, "Content-Type": "text/plain; charset=utf-8" });
  return response.end(readFileSync(`${server.runs}/${name}`));
};

/** UI-R2, UI-R11, UI-R12: one request, checked in that order: host, secret, then the page or the action. */
const route = (server, request, response) => {
  if (!hostAllowed(request.headers.host, server.port)) return send(response, 421, refusalPage(421));
  const access = authorizeRequest({ url: request.url, cookie: request.headers.cookie, secret: server.secret, port: server.port });
  if (access.kind === "refuse") return send(response, access.status, refusalPage(access.status));
  if (access.kind === "login") return send(response, 303, "", { Location: access.location, "Set-Cookie": access.setCookie });
  const path = requestPath(request.url);
  if (path === null) return send(response, 400, refusalPage(400));
  if (path === "/run") return request.method === "POST" ? runRequest(server, request, response) : send(response, 405, refusalPage(405), { Allow: "POST" });
  if (path.startsWith("/runs/")) return request.method === "GET" ? showRun(server, path.slice("/runs/".length), response) : send(response, 405, refusalPage(405), { Allow: "GET" });
  if (path !== "/") return send(response, 404, refusalPage(404));
  if (request.method !== "GET") return send(response, 405, refusalPage(405), { Allow: "GET" });
  return send(response, 200, renderHome({ ...readFacts(server.config), formToken: server.formToken, runs: keptRuns(server.runs) }));
};

// UI-F2: one failing request answers 500 and is reported in the terminal; it never stops the server.
const handle = (server) => async (request, response) => {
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
 * @param {{port: number, say: (line: string) => void, complain: (line: string) => void}} options
 */
export const serveUi = (config, { port, say, complain }) =>
  new Promise((resolve) => {
    // UI-R6, UI-R9, UI-R10: the server's state: its secrets, the folder of its run files, the command running.
    const state = {
      config,
      port,
      complain,
      secret: randomBytes(24).toString("base64url"),
      formToken: randomBytes(24).toString("base64url"),
      runs: runsDir(process.env, homedir()),
      running: null,
    };
    const server = createServer(handle(state));
    server.on("clientError", answerClientError);
    server.on("error", (error) => {
      complain(
        error.code === "EADDRINUSE"
          ? `nbs ui: port ${port} is in use by another program: choose another with --port.`
          : `nbs ui: cannot listen on ${UI_ADDRESS}:${port}: ${error.message}`,
      );
      resolve(1);
    });
    server.listen(port, UI_ADDRESS, () => {
      say(`nbs ui for ${config.hostName}: open http://${UI_ADDRESS}:${port}/?key=${state.secret}`);
      say("Only this machine can reach it, and only with that address. Ctrl-C stops it.");
    });
  });
