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

// A Node script run from stdin (`node - <args>`), sent base64-encoded: no quote reaches the shell that runs it (the
// build's `bash -c '…'`, provision-vm's `bash -lic '…'`).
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

/** VM-R15: what the check prints: `yes` both trusted, `no`, `error` (the file can't be read, isn't a JSON object, or isn't a plain file: a link is never written through). */
export const TRUST_ANSWERS = ["yes", "no", "error"];

const quoted = (text) => `'${text.replaceAll("'", "'\\''")}'`;

// Read as a JSON object, or null when missing; anything else throws.
const READ_STATE = `const fs = require("fs");
const readState = (path) => {
  let text;
  try {
    if (!fs.lstatSync(path).isFile()) throw new Error(path + " is not a plain file (a link?): never written through");
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
  try {
    text = fs.readFileSync(path, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
  const state = JSON.parse(text);
  if (!state || typeof state !== "object" || Array.isArray(state)) throw new Error(path + " is not a JSON object");
  return state;
};
const trustsFolders = ${trustsFolders.toString()};
const [path, ...folders] = process.argv.slice(2);
`;

const TRUST_CHECK_SOURCE = `${READ_STATE}let answer;
try {
  const state = readState(path);
  answer = state && trustsFolders(state, folders) ? "yes" : "no";
} catch {
  answer = "error";
}
console.log(answer);
`;

// Written whole: a temporary file of its own (one left by an interrupted run removed first), its mode the file's
// (a new one 600), renamed into place; never through a link; unchanged when already trusted.
const TRUST_WRITE_SOURCE = `${READ_STATE}const withTrustedFolders = ${withTrustedFolders.toString()};
const fail = (text) => {
  console.error(text);
  process.exit(1);
};
let existing;
try {
  existing = fs.lstatSync(path);
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}
if (existing && !existing.isFile()) fail(path + " is not a plain file (a link?): not written through");
let state;
try {
  state = readState(path) ?? {};
} catch (error) {
  fail(path + " can't be read as JSON: " + error.message + " (fix it by hand)");
}
if (trustsFolders(state, folders)) process.exit(0);
const mode = existing ? existing.mode & 0o777 : 0o600;
const temporary = path + ".nbs-tmp";
fs.rmSync(temporary, { force: true });
fs.writeFileSync(temporary, JSON.stringify(withTrustedFolders(state, folders), null, 2) + "\\n", { flag: "wx", mode });
fs.chmodSync(temporary, mode);
fs.renameSync(temporary, path);
`;

/** VM-R15: the shell command that prints whether every folder is trusted in `file` (TRUST_ANSWERS). It only reads. */
export const trustCheckCommand = (file, folders) => nodeFromStdin(TRUST_CHECK_SOURCE, [file, ...folders].map(quoted).join(" "));

/** VM-R15: the shell command that marks every folder trusted in `file` (run as the agent). */
export const trustFoldersCommand = (file, folders) => nodeFromStdin(TRUST_WRITE_SOURCE, [file, ...folders].map(quoted).join(" "));
