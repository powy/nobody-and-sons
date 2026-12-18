// The director role's claude flags for a project (spec docs/specs/AGC-vm-agent-config.md, AGC-R9), from
// ~/director/<project>/settings.json: one line, `--model '<m>' --effort '<e>'`, for the tmux launchers (nbs-director, nbs
// start), which can't read JSON. Invalid settings: the reason on stderr, nothing on stdout, exit 1 (DIR-D9).
// Usage: node director-flags.mjs <project>
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { checksHold } from "./lib/full-check.mjs";
import { claudeFlags, parseSettings } from "./lib/settings.mjs";

const project = process.argv[2] ?? "";
if (!/^[A-Za-z0-9_-]+$/.test(project)) {
  console.error(`Not a project name: ${project} (letters, digits, - and _ only)`);
  process.exit(2);
}
const path = join(homedir(), "director", project, "settings.json");
let text;
try {
  text = readFileSync(path, "utf8");
} catch (error) {
  if (error.code !== "ENOENT") {
    console.error(`${path}: ${error.message}`);
    process.exit(1);
  }
}
const parsed = parseSettings(text);
if (!parsed.ok) {
  console.error(`${path}: ${parsed.error}`);
  process.exit(1);
}
// CHK-R3: said at start (stderr: stdout is the flags line); the loop holds every task until the key is set.
const hold = checksHold(parsed.settings);
if (hold) console.error(`warning: ${hold.reason}: no task starts until then`);
// Each value quoted: the launchers type the line into a shell, where [..] would be a pattern (values hold no quote).
const [modelFlag, model, effortFlag, effort] = claudeFlags(parsed.settings, "director");
console.log(`${modelFlag} '${model}' ${effortFlag} '${effort}'`);
