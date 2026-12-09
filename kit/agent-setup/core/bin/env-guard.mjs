#!/usr/bin/env node
// env-guard — pre-tool hook for coding agents: keeps Python and Node work inside the project.
// Usage (from a tool's hook config): node env-guard.mjs --tool <claude|codex|antigravity|vibe>
//
// Rules
//   Python: global interpreter and pip are refused. Use the shared venv (path in ~/.agent-workflow/config.json,
//           key sharedVenv; default ~/.agent-workflow/venv), or the project's own .venv if it has one, or an activated
//           venv, or uv run / uv add / poetry run. Only for a compatibility problem: a temporary .venv-tmp-<task> venv,
//           announced to the user (instructions in AGENTS.md; the guard allows creating and using it).
//   Node:   global installs are refused (-g, --global, yarn global, npm link…); local installs into node_modules are fine.
//           Changing global npm config or the Node version (nvm, fnm, volta) asks first.
//   Never:  sudo for pip/npm, pip --user or --break-system-packages, uv --system.
//   Ask:    installing from a URL, git, a file or a custom index/registry, global tools (pipx/uv tool install,
//           corepack enable), and piping a downloaded script into a shell. Registry installs into the venv or
//           node_modules need no approval.
//   In a VM: unattended (AGENT_WORKFLOW_UNATTENDED=1, set by the factory) every "ask" is "deny", except what the user
//           allowed there (IMG-D9): global tool installs, corepack enable, package-manager config, Node version
//           managers, as long as the command names no source (a URL, git+, file:, an index, registry or mirror, in a
//           word, a flag, a config key or a variable in front) and has no sudo.
// Output follows each tool's hook protocol. On any internal error the guard stays silent (lets the command through).
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

const argValue = (name) => {
  const index = process.argv.indexOf(name);
  return index > -1 ? process.argv[index + 1] : undefined;
};
const tool = argValue("--tool") ?? "claude";

// ---------- analysis (pure) ----------
const VENV_PATH = /(^|[\\/])(\.?venv[^\\/]*|\.tox|virtualenvs|\.direnv)[\\/]/i;
const ACTIVATE = /[\\/](bin|scripts)[\\/]activate(\.ps1|\.bat|\.fish|\.csh)?\b/i;

// Shared venv: ~/.agent-workflow/config.json → { "sharedVenv": "<path>" }; default ~/.agent-workflow/venv.
const expandHome = (p) => p.replace(/^~(?=[\\/]|$)/, homedir()).replace(/^\$HOME(?=[\\/]|$)/, homedir()).replace(/^%USERPROFILE%/i, homedir());
const readSharedVenv = () => {
  const configFile = process.env.AGENT_WORKFLOW_CONFIG ?? join(homedir(), ".agent-workflow", "config.json");
  try {
    if (existsSync(configFile)) {
      const value = JSON.parse(readFileSync(configFile, "utf8")).sharedVenv;
      if (value) return resolve(expandHome(value));
    }
  } catch {}
  return join(homedir(), ".agent-workflow", "venv");
};
const SHARED_VENV = readSharedVenv();
const norm = (p) => p.replace(/\\/g, "/").toLowerCase();
const inSharedVenv = (program) => norm(resolve(expandHome(program))).startsWith(norm(SHARED_VENV) + "/");
const PYTHON = /^(python[0-9.]*|pip[0-9.]*|py)$/;
const NODE_PM = new Set(["npm", "pnpm", "yarn", "bun"]);
const REMOTE_SOURCE = /^(git\+|git:|https?:\/\/|ssh:|github:|gitlab:|bitbucket:|file:)/i;
const SUDO_VALUE_OPTIONS = new Set(["-u", "-g", "-C", "-h", "-p", "-r", "-t", "-U", "-D", "-R", "-T", "--user", "--group", "--host", "--prompt", "--role", "--type", "--other-user", "--chdir", "--chroot", "--close-from", "--command-timeout"]);
const SOURCE_FLAGS = new Set(["-i", "--index-url", "--extra-index-url", "--trusted-host", "-f", "--find-links", "--registry", "--index"]);
const REMOTE_SCRIPT = /\b(curl|wget|iwr|irm|invoke-webrequest|invoke-restmethod)\b[^|]*\|\s*(sudo\s+)?(sh|bash|zsh|python[0-9.]*|node|iex|invoke-expression)\b/i;
const WRAPPERS = new Set(["env", "time", "nohup", "exec", "command", "&", "call"]);

const SETUP_HINT =
  `Use the shared venv: ${SHARED_VENV}/bin/python and ${SHARED_VENV}/bin/pip (Windows: ${SHARED_VENV}\\Scripts\\python.exe), ` +
  "or the project's own .venv if it has one. Installing packages there needs no approval. " +
  "Only if a dependency conflicts with the shared venv: create a temporary venv `.venv-tmp-<task>` in the project, tell the user, and log it.";

const programName = (token) => token.split(/[\\/]/).pop().toLowerCase().replace(/\.(exe|cmd|bat|ps1)$/, "");

const parseSegment = (segment) => {
  const tokens = segment.trim().split(/\s+/).filter(Boolean).map((t) => t.replace(/^["']|["']$/g, ""));
  let sudo = false;
  const assigns = [];
  while (tokens.length) {
    const head = tokens[0];
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(head)) assigns.push(tokens.shift());
    else if (head === "sudo" || head === "doas") {
      // Its options too (sudo -H, -E, -u root): the command is what follows them.
      sudo = true;
      tokens.shift();
      while (tokens.length && tokens[0].startsWith("-")) {
        const option = tokens.shift();
        if (SUDO_VALUE_OPTIONS.has(option)) tokens.shift();
      }
    }
    else if (WRAPPERS.has(head.toLowerCase())) tokens.shift();
    else break;
  }
  const [program = "", ...args] = tokens;
  return { program, name: programName(program), args, sudo, assigns };
};

const isInstall = (name, args) => {
  const [sub, sub2] = args;
  if (/^pip[0-9.]*$/.test(name)) return sub === "install";
  if (/^python|^py$/.test(name)) return args.includes("pip") && args.includes("install");
  if (name === "uv") return sub === "add" || (sub === "pip" && sub2 === "install");
  if (["poetry", "pdm"].includes(name)) return sub === "add";
  if (name === "pipenv") return sub === "install";
  if (NODE_PM.has(name)) return ["install", "i", "add"].includes(sub);
  return false;
};

const sourceConcern = (name, args) => {
  if (!isInstall(name, args)) return null;
  const remote = args.find((a) => REMOTE_SOURCE.test(a) || /\.(tgz|tar\.gz|whl)$/i.test(a) && REMOTE_SOURCE.test(a));
  if (remote) return `installing from ${remote}`;
  const flag = args.find((a) => SOURCE_FLAGS.has(a.split("=")[0]));
  if (flag) return `installing with ${flag.split("=")[0]} (custom index or registry)`;
  return null;
};

// IMG-D9: a source named anywhere in a command the user allowed in a VM: a URL or git+/file:/ssh: form (also as a
// flag's or variable's value), an index, registry or mirror flag, a registry config key, or such a variable in front.
// Also a file the line points to that can name one (a config or requirements file), and an argument the shell expands
// ($, a backtick): its value isn't on the line. pipx's -f is --force, not pip's --find-links.
const SOURCE_FORM = /:\/\/|^(git\+|git:|file:|ssh:|github:|gitlab:|bitbucket:)/i;
const VM_SOURCE_FLAGS = new Set([...SOURCE_FLAGS, "--default-index", "--node-dist-mirror", "--mirror", "--config-file", "--with-requirements", "-r", "--requirement", "--requirements", "-c", "--constraint", "--constraints"]);
// Also one that moves where the tool reads its config (HOME, XDG_CONFIG_HOME, yarn's rc file name).
const SOURCE_VARIABLE = /(^|_)(INDEX_URL|DEFAULT_INDEX|INDEX_STRATEGY|FIND_LINKS|CONFIG_FILE)$|^UV_INDEX$|REGISTRY|MIRROR|USERCONFIG|GLOBALCONFIG|^HOME$|XDG_CONFIG_HOME|RC_FILENAME/i;
const configKey = (name, args) => {
  const at = args[0] === "config" ? 2 : args[0] === "set" ? 1 : -1;
  return at > 0 && (args[at - 1] === "set" || args[0] === "set") ? (args[at] ?? "").split("=")[0] : "";
};
const namesSource = (name, args, assigns) =>
  assigns.some((assign) => SOURCE_VARIABLE.test(assign.split("=")[0]) || SOURCE_FORM.test(assign.slice(assign.indexOf("=") + 1))) ||
  /registry/i.test(configKey(name, args)) ||
  args.some((arg) => {
    const value = arg.includes("=") ? arg.slice(arg.indexOf("=") + 1).replace(/^["']/, "") : arg;
    const flag = arg.split("=")[0];
    // A flag inside a value too (--pip-args="-r req.txt").
    const inner = value.split(/\s+/)[0];
    return SOURCE_FORM.test(arg) || SOURCE_FORM.test(value) || /[$`]/.test(arg) || (VM_SOURCE_FLAGS.has(flag) && !(name === "pipx" && flag === "-f")) || (inner !== arg && VM_SOURCE_FLAGS.has(inner));
  });
// The whole line, for what a part alone can't show: a source written elsewhere on it (a variable set in an earlier part,
// a heredoc's lines), or a here-document or a substitution feeding the command.
const LINE_SOURCE = /:\/\/|(^|[\s='"])(git\+|file:)|<<|\$\(|`/i;

const checkSegment = ({ program, name, args, sudo, assigns = [] }, venvActive) => {
  const deny = (reason) => ({ decision: "deny", reason });
  const ask = (reason) => ({ decision: "ask", reason: `Needs the user's approval: ${reason}.` });
  // IMG-D9: asked when attended; allowed unattended (in a VM) unless it names a source or runs with sudo.
  const vmAsk = (reason) => ({ ...ask(reason), inVm: !sudo && !namesSource(name, args, assigns) });

  // Python
  if (PYTHON.test(name)) {
    if (sudo) return deny(`\`sudo ${name}\` is not allowed. ${SETUP_HINT}`);
    if (args.some((a) => a === "--user" || a === "--break-system-packages")) {
      return deny(`\`${name} ${args.join(" ")}\` writes to the global Python. ${SETUP_HINT}`);
    }
    const inVenv = VENV_PATH.test(program) || inSharedVenv(program) || venvActive || Boolean(process.env.VIRTUAL_ENV);
    const versionOnly = args.length === 1 && ["-V", "--version"].includes(args[0]);
    const createsVenv = /^python|^py$/.test(name) && args.includes("-m") && ["venv", "virtualenv"].includes(args[args.indexOf("-m") + 1]);
    if (!inVenv && !versionOnly && !createsVenv) return deny(`\`${name}\` here is the global Python. ${SETUP_HINT}`);
  }
  if (name === "uv") {
    if (args.includes("--system") || args.includes("--break-system-packages")) return deny(`\`uv ${args.join(" ")}\` targets the global Python. ${SETUP_HINT}`);
    if (args[0] === "tool" && args[1] === "install") return vmAsk(`\`uv tool install\` installs a tool globally`);
  }
  if (name === "pipx" && ["install", "inject", "upgrade"].includes(args[0])) return vmAsk(`\`pipx ${args[0]}\` installs a tool globally`);

  // Node
  if (NODE_PM.has(name) || ["npx", "pnpx", "bunx", "corepack"].includes(name)) {
    if (sudo) return deny(`\`sudo ${name}\` is not allowed: install into the project's node_modules instead.`);
    const global = args.some((a) => ["-g", "--global", "--location=global"].includes(a)) ||
      (args.includes("--location") && args[args.indexOf("--location") + 1] === "global");
    if (global || (name === "yarn" && args[0] === "global")) {
      return deny(`Global Node installs are not allowed. Install into the project instead (\`${name} add -D <pkg>\` / \`npm install --save-dev <pkg>\`) and run it with \`npx\` or a package script.`);
    }
    if (NODE_PM.has(name) && args[0] === "link") return deny(`\`${name} link\` uses the global Node folder. Use a local dependency or a workspace instead.`);
    if (name === "corepack" && args[0] === "enable") return vmAsk(`\`corepack enable\` writes global shims`);
    if (NODE_PM.has(name) && (["set", "delete"].includes(args[0]) || (args[0] === "config" && ["set", "delete", "edit"].includes(args[1])))) {
      return vmAsk(`\`${name} ${args.slice(0, 2).join(" ")}\` changes the user's global ${name} configuration`);
    }
  }
  // Node version managers change the global Node
  if (["nvm", "fnm", "volta", "n"].includes(name) && ["install", "use", "alias", "default", "uninstall", "pin"].includes(args[0])) {
    return vmAsk(`\`${name} ${args[0]}\` changes the global Node installation`);
  }

  const concern = sourceConcern(name, args);
  if (concern) return ask(concern);
  return { decision: "allow" };
};

// An ask the user allowed in a VM ranks below any other ask, so a line with both keeps the other (IMG-D9).
const rank = (result) => ({ allow: 0, ask: result.inVm ? 1 : 2, deny: 3 })[result.decision];
const analyze = (command) => {
  // A line continued with a backslash is one command (IMG-D9 review: split, its second half was read alone).
  const joined = command.replace(/\\\r?\n/g, " ");
  if (REMOTE_SCRIPT.test(joined)) return { decision: "ask", reason: "Needs the user's approval: piping a downloaded script into a shell or interpreter." };
  let venvActive = false;
  let worst = { decision: "allow" };
  for (const segment of joined.split(/&&|\|\||;|\||\r?\n/)) {
    if (ACTIVATE.test(segment)) { venvActive = true; continue; }
    const parsed = parseSegment(segment);
    if (!parsed.program) continue;
    const result = checkSegment(parsed, venvActive);
    if (rank(result) > rank(worst)) worst = result;
  }
  return worst.inVm && LINE_SOURCE.test(joined) ? { ...worst, inVm: false } : worst;
};

// ---------- tool protocol ----------
const extractCommand = (raw) => {
  const input = raw.tool_input ?? raw.toolCall?.args ?? {};
  const value = input.command ?? input.CommandLine ?? input.cmd ?? input.commandLine;
  return Array.isArray(value) ? value.join(" ") : typeof value === "string" ? value : "";
};

const respond = (result) => {
  // Unattended (factory VMs set AGENT_WORKFLOW_UNATTENDED=1): nobody answers a prompt, so "ask" becomes "deny"
  // with its reason, and the agent parks the task instead of waiting.
  // IMG-D9: in a VM, what the user allowed there goes through.
  const unattended = process.env.AGENT_WORKFLOW_UNATTENDED === "1" && result.decision === "ask";
  if (unattended && result.inVm) return;
  const { decision, reason } = unattended ? { decision: "deny", reason: `${result.reason} Unattended: park this task with the exact command for the user.` } : result;
  if (decision === "allow") return; // say nothing: the tool's own permission rules apply
  const stopNote = decision === "ask" ? " Stop and ask the user before retrying." : "";
  switch (tool) {
    case "claude":
      return console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: decision, permissionDecisionReason: reason } }));
    case "codex": // documented: deny only
      return console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason + stopNote } }));
    case "antigravity":
      return console.log(JSON.stringify({ decision, reason }));
    case "vibe": // documented: allow / deny only
      return console.log(JSON.stringify({ decision: "deny", reason: reason + stopNote }));
    default:
      return console.log(JSON.stringify({ decision, reason }));
  }
};

export { analyze };

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split(/[\\/]/).pop())) {
  try {
    const command = extractCommand(JSON.parse(readFileSync(0, "utf8") || "{}"));
    if (command) respond(analyze(command));
  } catch (error) {
    try { process.stderr.write(`env-guard: ${error.message}\n`); } catch {}
  }
  process.exit(0);
}
