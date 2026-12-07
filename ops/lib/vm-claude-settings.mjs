// The VM's Claude settings owned by the factory (spec docs/specs/IMG-base-image.md, IMG-R15, IMG-D5;
// docs/specs/VM-project-vm.md, VM-R11): the dotfiles' read restriction removed from the agent's settings, and
// env-guard's unattended answer checked. Used by the base image's build script and by provision-vm.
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
