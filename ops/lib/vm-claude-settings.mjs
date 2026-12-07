// The VM's Claude settings owned by the factory (spec docs/specs/IMG-base-image.md, IMG-R15, IMG-D5;
// docs/specs/VM-project-vm.md, VM-R11): the dotfiles' read restriction removed from the agent's settings, and
// env-guard's unattended answer checked; the project's folders trusted in Claude Code's per-user state (VM-R15). Used
// by the base image's build script and by provision-vm.
import { NODE_BIN } from "./layout.mjs";

/** IMG-R15: the key the dotfiles set, which a managed `false` can't override: it must be absent in a VM. */
export const BLOCK_READS_KEY = "blockReadsOutsideWorkingDirectories";

/** IMG-R15: the settings without the key, wherever it is (at the top, in `permissions`, deeper); the rest as it was. */
export const withoutBlockReads = (settings) => {
  if (Array.isArray(settings)) return settings.map(withoutBlockReads);
  if (!settings || typeof settings !== "object") return settings;
  return Object.fromEntries(
    Object.entries(settings)
      .filter(([key]) => key !== BLOCK_READS_KEY)
      .map(([key, value]) => [key, withoutBlockReads(value)]),
  );
};

// A Node script run from stdin (`node - <args>`), sent base64-encoded: none of its quotes reaches the shell that runs
// it (the build's `bash -c '…'`, provision-vm's `bash -lic '…'`). `args` must already be shell-quoted.
const nodeFromStdin = (source, args = "") => `printf %s ${Buffer.from(source).toString("base64")} | base64 -d | ${NODE_BIN} -${args ? ` ${args}` : ""}`;

// The file rewritten only when the key is there (a temporary file renamed, its mode kept); missing: nothing to do;
// not JSON: an error, the file left as it is.
const REMOVE_SOURCE = `const fs = require("fs");
const K = ${JSON.stringify(BLOCK_READS_KEY)};
const withoutBlockReads = ${withoutBlockReads.toString().replaceAll("BLOCK_READS_KEY", "K")};
// The name anywhere, as the probe's and the build's grep see it.
const holdsKey = (text) => text.includes(K);
const path = process.argv[2];
let text;
try {
  text = fs.readFileSync(path, "utf8");
} catch (error) {
  if (error.code === "ENOENT") process.exit(0);
  throw error;
}
const settings = JSON.parse(text);
const kept = withoutBlockReads(settings);
if (JSON.stringify(kept) !== JSON.stringify(settings)) {
  // A temporary file of its own (one left by an interrupted run is removed first, never written through).
  const temporary = path + ".nbs-tmp";
  fs.rmSync(temporary, { force: true });
  fs.writeFileSync(temporary, JSON.stringify(kept, null, 2) + "\\n", { flag: "wx" });
  fs.chmodSync(temporary, fs.statSync(path).mode & 0o777);
  fs.renameSync(temporary, path);
}
// The key's name still in the file (as a value, say) would keep the checks failing: said, not hidden.
if (holdsKey(fs.readFileSync(path, "utf8"))) {
  console.error(path + " still holds " + K);
  process.exit(1);
}
`;

/** IMG-R15, VM-R11: the shell command that removes the key from `file` (run as the agent). */
export const removeBlockReadsCommand = (file) => nodeFromStdin(REMOVE_SOURCE, file);

/** IMG-R15, VM-R11: a command env-guard asks the user about (IMG-Q7): unattended, it must be denied. */
export const GUARD_SAMPLE_COMMAND = "npm config set registry https://registry.invalid";

/** VM-R11: what the check prints: env-guard's decision, `missing` without env-guard, `error` when it fails. */
export const GUARD_DECISIONS = ["deny", "ask", "allow", "missing", "error"];

const GUARD_SOURCE = `const { spawnSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const guard = os.homedir() + "/.agent-workflow/bin/env-guard.mjs";
const say = (word) => { console.log(word); process.exit(0); };
if (!fs.existsSync(guard)) say("missing");
const input = JSON.stringify({ tool_name: "Bash", tool_input: { command: ${JSON.stringify(GUARD_SAMPLE_COMMAND)} }, cwd: os.homedir() });
const result = spawnSync(process.execPath, [guard, "--tool", "claude"], { input, encoding: "utf8", timeout: 20000, env: { ...process.env, AGENT_WORKFLOW_UNATTENDED: "1" } });
if (result.status !== 0) say("error");
if (!result.stdout.trim()) say("allow");
try {
  const decision = JSON.parse(result.stdout).hookSpecificOutput?.permissionDecision;
  say(["deny", "ask", "allow"].includes(decision) ? decision : "error");
} catch {
  say("error");
}
`;

/**
 * IMG-R15, VM-R11: the shell command that prints env-guard's answer, unattended, to GUARD_SAMPLE_COMMAND (one of
 * GUARD_DECISIONS), run as the agent. It only reads.
 */
export const GUARD_CHECK_COMMAND = nodeFromStdin(GUARD_SOURCE);

/** VM-R15: the folders trusted in Claude Code's per-user state (~/.claude.json), everything else kept. */
export const withTrustedFolders = (state, folders) => ({
  ...state,
  projects: {
    ...state.projects,
    ...Object.fromEntries(folders.map((folder) => [folder, { ...state.projects?.[folder], hasTrustDialogAccepted: true }])),
  },
});

/** VM-R15: whether every folder is trusted. */
export const trustsFolders = (state, folders) => folders.every((folder) => state?.projects?.[folder]?.hasTrustDialogAccepted === true);

/**
 * VM-R15: what the check prints: `yes` every folder trusted, `no`, or the kind of fault that keeps the file from
 * being used (never rewritten: the user fixes it by hand): `error-link` not a plain file (a link is never written
 * through), `error-read` can't be read, `error-json` not a JSON object, `error-projects` its `projects` isn't an
 * object, `error-entry` a folder's entry under `projects` isn't an object. Fixed words: the VM's output stays short.
 */
export const TRUST_FAULTS = ["link", "read", "json", "projects", "entry"];
export const TRUST_ANSWERS = ["yes", "no", ...TRUST_FAULTS.map((fault) => `error-${fault}`)];

const shellQuote = (text) => `'${text.replaceAll("'", "'\\''")}'`;

// The file's identity, to see whether a running Claude rewrote it meanwhile ("" when missing).
// readState: a JSON object, or null when missing; anything else throws, with the kind of fault (TRUST_FAULTS).
const READ_STATE = `const fs = require("fs");
const fault = (kind, text) => Object.assign(new Error(text), { kind });
const isObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const identity = (path) => {
  try {
    const stat = fs.lstatSync(path);
    return [stat.ino, stat.size, stat.mtimeMs].join(":");
  } catch (error) {
    if (error.code === "ENOENT") return "";
    throw error;
  }
};
const [path, ...folders] = process.argv.slice(2);
const readState = () => {
  let text;
  try {
    if (!fs.lstatSync(path).isFile()) throw fault("link", path + " is not a plain file (a link?): never written through");
    text = fs.readFileSync(path, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error.kind ? error : fault("read", path + ": " + error.message);
  }
  let state;
  try {
    state = JSON.parse(text);
  } catch (error) {
    throw fault("json", path + " is not JSON: " + error.message);
  }
  if (!isObject(state)) throw fault("json", path + " is not a JSON object");
  // Anything but objects where the folders' entries go would be mangled by a rewrite: fixed by hand instead.
  if (state.projects != null && !isObject(state.projects)) throw fault("projects", path + ": projects is not an object");
  const odd = folders.find((folder) => state.projects?.[folder] != null && !isObject(state.projects[folder]));
  if (odd) throw fault("entry", path + ": the entry of " + odd + " is not an object");
  return state;
};
const trustsFolders = ${trustsFolders.toString()};
`;

const TRUST_CHECK_SOURCE = `${READ_STATE}let answer;
try {
  const state = readState();
  answer = state && trustsFolders(state, folders) ? "yes" : "no";
} catch (error) {
  answer = "error-" + (error.kind ?? "read");
}
console.log(answer);
`;

// Written whole: a temporary file of its own (one left by an interrupted run removed first), its mode the file's
// (a new one 600), flushed to disk, renamed into place; never through a link; unchanged when already trusted. A
// file a running Claude rewrote meanwhile is left to it: the step fails, and the next provision-vm tries again.
const TRUST_WRITE_SOURCE = `${READ_STATE}const withTrustedFolders = ${withTrustedFolders.toString()};
const fail = (text) => {
  console.error(text);
  process.exit(1);
};
const before = identity(path);
let state;
try {
  state = readState() ?? {};
} catch (error) {
  fail("can't use " + error.message.replace(path + ": ", path + " (") + (error.message.startsWith(path + ": ") ? ")" : "") + ": fix it by hand");
}
if (trustsFolders(state, folders)) process.exit(0);
const mode = before ? fs.lstatSync(path).mode & 0o777 : 0o600;
const temporary = path + ".nbs-tmp";
fs.rmSync(temporary, { force: true });
const fd = fs.openSync(temporary, "wx", mode);
fs.writeSync(fd, JSON.stringify(withTrustedFolders(state, folders), null, 2) + "\\n");
fs.fsyncSync(fd);
fs.closeSync(fd);
fs.chmodSync(temporary, mode);
if (identity(path) !== before) {
  fs.rmSync(temporary, { force: true });
  fail(path + " changed while it was being written (a running claude?): left as it is; run provision-vm again");
}
fs.renameSync(temporary, path);
`;

// The arguments go through the shell already quoted; the script itself is base64 (nodeFromStdin).
const nodeWithArgs = (source, args) => nodeFromStdin(source, args.map(shellQuote).join(" "));

/** VM-R15: the shell command that prints whether every folder is trusted in `file` (TRUST_ANSWERS). It only reads. */
export const trustCheckCommand = (file, folders) => nodeWithArgs(TRUST_CHECK_SOURCE, [file, ...folders]);

/** VM-R15: the shell command that marks every folder trusted in `file` (run as the agent). */
export const trustFoldersCommand = (file, folders) => nodeWithArgs(TRUST_WRITE_SOURCE, [file, ...folders]);

// IMG-R19: the image's build runs these inside its single-quoted `bash -c '…'`, where a shell-quoted argument would
// end the quote: the home is passed bare, so only a plain absolute path is accepted.
const plainHome = (home) => {
  if (!/^\/[A-Za-z0-9._/-]+$/.test(home)) throw new Error(`the agent's home must be a plain absolute path: ${home}`);
  return `${home}/.claude.json ${home}`;
};

/** IMG-R19: the build's command that trusts the agent's whole home in its ~/.claude.json (only that key added). */
export const trustHomeCommand = (home) => nodeFromStdin(TRUST_WRITE_SOURCE, plainHome(home));

/** IMG-R19: the build's check that the agent's home is trusted (TRUST_ANSWERS). It only reads. */
export const trustHomeCheckCommand = (home) => nodeFromStdin(TRUST_CHECK_SOURCE, plainHome(home));

/** IMG-R7, IMG-R19: the keys by which Claude Code tells one installation from another (`claude install` writes them). */
export const IDENTITY_KEYS = ["userID", "machineID"];

/** IMG-R7: the state without Claude Code's identity, the rest as it was. */
export const withoutIdentity = (state) => Object.fromEntries(Object.entries(state).filter(([key]) => !IDENTITY_KEYS.includes(key)));

// Rewritten (a temporary file renamed, 600) only when an identity key is there; never through a link.
const STRIP_IDENTITY_SOURCE = `${READ_STATE}const IDENTITY_KEYS = ${JSON.stringify(IDENTITY_KEYS)};
const withoutIdentity = ${withoutIdentity.toString()};
const state = readState();
if (state && IDENTITY_KEYS.some((key) => key in state)) {
  const temporary = path + ".nbs-tmp";
  fs.rmSync(temporary, { force: true });
  const fd = fs.openSync(temporary, "wx", 0o600);
  fs.writeSync(fd, JSON.stringify(withoutIdentity(state), null, 2) + "\\n");
  fs.fsyncSync(fd);
  fs.closeSync(fd);
  fs.renameSync(temporary, path);
}
`;

/** IMG-R7: the build's command that removes Claude Code's identity from the agent's ~/.claude.json (as agent). */
export const stripIdentityCommand = (home) => nodeFromStdin(STRIP_IDENTITY_SOURCE, plainHome(home));
