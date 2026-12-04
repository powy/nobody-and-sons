// Interface V1, imperative part (spec docs/specs/UI-review-interface.md): reads the host's facts and serves the pages
// built by ops/lib/ui.mjs. Runs as the user, never as root; listens on its own loopback address only (UI-R1, UI-D7).
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { quietly } from "./host.mjs";
import { projectPaths } from "./layout.mjs";
import { observeBaseImage, observeDomain } from "./nbs-vm.mjs";
import { parseMemAvailableKiB } from "./nbs-vm-plan.mjs";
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

/** UI-R2, UI-R11, UI-R12: one request, checked in that order: host, secret, then the page. */
const route = (config, port, secret, request, response) => {
  if (!hostAllowed(request.headers.host, port)) return send(response, 421, refusalPage(421));
  const access = authorizeRequest({ url: request.url, cookie: request.headers.cookie, secret, port });
  if (access.kind === "refuse") return send(response, access.status, refusalPage(access.status));
  if (access.kind === "login") return send(response, 303, "", { Location: access.location, "Set-Cookie": access.setCookie });
  const path = requestPath(request.url);
  if (path === null) return send(response, 400, refusalPage(400));
  if (path !== "/") return send(response, 404, refusalPage(404));
  if (request.method !== "GET") return send(response, 405, refusalPage(405), { Allow: "GET" });
  return send(response, 200, renderHome(readFacts(config)));
};

// UI-F2: one failing request answers 500 and is reported in the terminal; it never stops the server.
const handle = (config, port, secret, complain) => (request, response) => {
  try {
    route(config, port, secret, request, response);
  } catch (error) {
    complain(`nbs ui: ${request.method} failed: ${error.stack ?? error.message}`);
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
    const secret = randomBytes(24).toString("base64url");
    const server = createServer(handle(config, port, secret, complain));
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
      say(`nbs ui for ${config.hostName}: open http://${UI_ADDRESS}:${port}/?key=${secret}`);
      say("Only this machine can reach it, and only with that address. Ctrl-C stops it.");
    });
  });

// UI-S2 stub.
export const runChild = async () => ({ status: null });
