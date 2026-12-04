// Interface V1, imperative part (spec docs/specs/UI-review-interface.md): reads the host's facts and serves the pages
// built by ops/lib/ui.mjs. Runs as the user, never as root; binds 127.0.0.1 only (UI-R1).
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { projectPaths } from "./layout.mjs";
import { observeBaseImage, observeDomain } from "./nbs-vm.mjs";
import { parseMemAvailableKiB } from "./nbs-vm-plan.mjs";
import { SECURITY_HEADERS, authorizeRequest, hostAllowed, parseBareBranches, refusalPage, renderHome } from "./ui.mjs";

const LISTEN_ADDRESS = "127.0.0.1";

const readMemAvailableKiB = () => {
  try {
    return parseMemAvailableKiB(readFileSync("/proc/meminfo", "utf8"));
  } catch {
    return null;
  }
};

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
    memAvailableKiB: readMemAvailableKiB(),
    factory: { baseImage: pool.noBaseImage === null ? null : !pool.noBaseImage, ...(pool.error ? { poolError: pool.error } : {}) },
    projects: config.projects.map((project) => ({
      name: project.name,
      github: `${project.owner}/${project.repo}`,
      memoryGiB: project.vm.memoryGiB,
      ...observeDomain(`nbs-${project.name}`),
      ...readBareBranches(projectPaths(config.root, project.name).bareRepo),
    })),
  };
};

const send = (response, status, body, extraHeaders = {}) => {
  response.writeHead(status, { ...SECURITY_HEADERS, "Content-Type": "text/html; charset=utf-8", ...extraHeaders });
  response.end(body);
};

/** UI-R2, UI-R11, UI-R12: one request, checked in that order: host, secret, then the page. */
const handle = (config, port, secret) => (request, response) => {
  if (!hostAllowed(request.headers.host, port)) return send(response, 421, refusalPage(421));
  const access = authorizeRequest({ url: request.url, cookie: request.headers.cookie, secret });
  if (access.kind === "refuse") return send(response, access.status, refusalPage(access.status));
  if (access.kind === "login") return send(response, 303, "", { Location: access.location, "Set-Cookie": access.setCookie });
  const path = new URL(request.url, "http://localhost").pathname;
  if (request.method !== "GET" || path !== "/") return send(response, 404, refusalPage(404));
  return send(response, 200, renderHome(readFacts(config)));
};

/**
 * UI-R1: serves the interface until the process is stopped. Resolves to an exit code when the server can't start.
 * @param {object} config the host's configuration (ops/lib/config.mjs)
 * @param {{port: number, say: (line: string) => void}} options
 */
export const serveUi = (config, { port, say }) =>
  new Promise((resolve) => {
    const secret = randomBytes(24).toString("base64url");
    const server = createServer(handle(config, port, secret));
    server.on("error", (error) => {
      say(error.code === "EADDRINUSE" ? `nbs ui: port ${port} is in use by another program: choose another with --port.` : `nbs ui: cannot listen on ${LISTEN_ADDRESS}:${port}: ${error.message}`);
      resolve(1);
    });
    server.listen(port, LISTEN_ADDRESS, () => {
      say(`nbs ui for ${config.hostName}: open http://${LISTEN_ADDRESS}:${port}/?key=${secret}`);
      say("Only this machine can reach it, and only with that address. Ctrl-C stops it.");
    });
  });
