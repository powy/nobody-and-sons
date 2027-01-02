// The director's settings (spec docs/specs/DIR-director.md, DIR-R1): ~/director/<project>/settings.json, written by
// the user or the host. Every key is optional and takes its default; a change applies from the next task.
import { isPathPattern } from "./documents.mjs";

export const DEFAULT_SETTINGS = Object.freeze({
  quota: Object.freeze({ fiveHourPercent: 80, weekPercent: 90, weeklyPacePercentPerDay: 14 }),
  maxConcurrentTasks: 1,
  keepGoing: false,
  unreviewedLimit: 20,
  // DIR-R11 (S2a): a session's time limit in hours, failed attempts before a task is blocked, and the shell command
  // that checks a done branch before its push (null: the session's own done is enough, DIR-D13).
  taskHours: 3,
  maxAttempts: 2,
  checkCommand: null,
  // CHK-R2, CHK-Q1, CHK-Q2: the shell command that checks a done branch fully (slow suites included) before its push;
  // null holds the gate (CHK-R3), "true" says the project has nothing to run. Exit 75: the environment failed (CHK-R5).
  fullCheckCommand: null,
  // CHK-D6: the loop reuses a pass a session recorded for the very commit it delivers; false: it always runs the check.
  reuseFullCheck: true,
  // CHK-D7: how many times the loop runs a full check that fails, at most: 2 (a pass at the second is said flaky), or 1.
  fullCheckRuns: 2,
  // CHK-R2, CHK-D10: the shell command of the project's big tests, never run two at a time; null: none. When they enter their
  // queue by themselves (SUITE_WHEN), and the hours a run may take, its second run included.
  suiteCommand: null,
  suiteWhen: "stack",
  suiteHours: 2,
  // CHK-D11: how many corrections the loop writes itself for a branch the big tests fail on, at most; 0: none.
  suiteCorrections: 2,
  // CUT-R6: the shell command of the general review by another model, given to each session with its branch's base after
  // it (CUT-D22); null: no general review.
  generalReviewCommand: null,
  // AGC-R9, AGC-Q5 (answered by the user, 2026-12-09): each role's model and effort, passed to every claude the director starts.
  directorModel: "opus",
  directorEffort: "high",
  taskModel: "sonnet",
  taskEffort: "medium",
  // FLW-R5, FLW-Q5 (answered by the user, 2026-12-15): the upkeep sessions' model and effort (a refresh's conflict or
  // failing check).
  upkeepModel: "sonnet",
  upkeepEffort: "medium",
  // FLW-D25: a conflict of at most this many files (0: never) and lines between the markers gets a short upkeep session,
  // ended after this many minutes; its model (null: upkeepModel) and effort.
  upkeepSmallFiles: 3,
  upkeepSmallLines: 60,
  upkeepSmallMinutes: 5,
  upkeepSmallModel: null,
  upkeepSmallEffort: "low",
  // REV-R5 (REV-D8): the tasks of one item a turn takes before the next item's turn.
  slicesPerTurn: 4,
  // ROL-R16: a correction interrupts the running task, which goes on afterwards; false: it waits for its session's end.
  correctionsInterrupt: true,
  // ROL-R20: `unmergedLimit` has no default: absent, no number of unmerged branches holds the roadmap (DIR-D7).
  // CHK-D13: nor `documentPaths`: absent, a document is what documents.mjs says.
});

const isPlainObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
const isPercent = (value) => typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100;
const isWholeFrom = (minimum) => (value) => Number.isInteger(value) && value >= minimum;
const isBoolean = (value) => typeof value === "boolean";
const isPositive = (value) => typeof value === "number" && Number.isFinite(value) && value > 0;
const isCommandOrNull = (value) => value === null || (typeof value === "string" && value.trim() !== "");

// AGC-R9: a model alias or full name (an optional [..] suffix), never read as an option or split by a shell.
const isModel = (value) => typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}(\[[A-Za-z0-9]{1,10}\])?$/.test(value);
/** AGC-R9: the effort levels of `claude --effort`. */
export const EFFORTS = Object.freeze(["low", "medium", "high", "xhigh", "max"]);
const isEffort = (value) => EFFORTS.includes(value);
/**
 * CHK-D10: what enters the big tests' queue: a stack's top, once for the stack (`idle`: run only when no task can start), every
 * delivered branch, or nothing by itself.
 */
const SUITE_WHEN = ["stack", "branch", "idle", "asked"];
const MODEL = { check: isModel, expected: "a model alias or full name (letters, digits, . _ -), e.g. opus or claude-opus-5-5" };
const EFFORT = { check: isEffort, expected: `one of ${EFFORTS.join(", ")}` };

const PERCENT = { check: isPercent, expected: "a percentage from 0 to 100" };
const QUOTA_KEYS = { fiveHourPercent: PERCENT, weekPercent: PERCENT, weeklyPacePercentPerDay: PERCENT };
const TOP_KEYS = {
  maxConcurrentTasks: { check: isWholeFrom(1), expected: "a whole number from 1" },
  keepGoing: { check: isBoolean, expected: "true or false" },
  unreviewedLimit: { check: isWholeFrom(0), expected: "a whole number from 0" },
  taskHours: { check: isPositive, expected: "a number above 0" },
  maxAttempts: { check: isWholeFrom(1), expected: "a whole number from 1" },
  checkCommand: { check: isCommandOrNull, expected: "a shell command, or null" },
  fullCheckCommand: { check: isCommandOrNull, expected: "a shell command, or null (null holds the gate: \"true\" says there is nothing to run)" },
  reuseFullCheck: { check: isBoolean, expected: "true or false" },
  fullCheckRuns: { check: (value) => value === 1 || value === 2, expected: "1 or 2" },
  documentPaths: { check: (value) => Array.isArray(value) && value.every(isPathPattern), expected: 'a list of path patterns from the repository\'s root, such as "docs/**" (empty: no branch is documents only)' },
  suiteCommand: { check: isCommandOrNull, expected: "a shell command, or null" },
  suiteWhen: { check: (value) => SUITE_WHEN.includes(value), expected: `one of ${SUITE_WHEN.join(", ")}` },
  suiteHours: { check: isPositive, expected: "a number above 0" },
  suiteCorrections: { check: isWholeFrom(0), expected: "a whole number from 0 (0: no correction)" },
  generalReviewCommand: { check: isCommandOrNull, expected: "a shell command, or null" },
  directorModel: MODEL,
  directorEffort: EFFORT,
  taskModel: MODEL,
  taskEffort: EFFORT,
  upkeepModel: MODEL,
  upkeepEffort: EFFORT,
  upkeepSmallFiles: { check: isWholeFrom(0), expected: "a whole number from 0 (0: no short session)" },
  upkeepSmallLines: { check: isWholeFrom(0), expected: "a whole number from 0" },
  upkeepSmallMinutes: { check: isPositive, expected: "a number above 0" },
  upkeepSmallModel: { check: (value) => value === null || isModel(value), expected: `${MODEL.expected}, or null (upkeepModel)` },
  upkeepSmallEffort: EFFORT,
  slicesPerTurn: { check: isWholeFrom(1), expected: "a whole number from 1" },
  correctionsInterrupt: { check: isBoolean, expected: "true or false" },
  unmergedLimit: { check: isWholeFrom(1), expected: "a whole number from 1 (no limit: leave the key out)" },
};

// Each role's model and effort, and the model it takes when its own is null.
const ROLES = { director: ["directorModel", "directorEffort"], task: ["taskModel", "taskEffort"], upkeep: ["upkeepModel", "upkeepEffort"], upkeepSmall: ["upkeepSmallModel", "upkeepSmallEffort", "upkeepModel"] };

/**
 * AGC-R9: the claude flags of a role (director: the director's own sessions; task: the implementers'; upkeep, FLW-R5:
 * a refresh's conflict or failing check; upkeepSmall, FLW-D25: a small conflict, on the upkeep role's model unless it has its own).
 */
export const claudeFlags = (settings, role) => {
  if (!Object.hasOwn(ROLES, role)) throw new Error(`unknown role: ${role} (director, task, upkeep or upkeepSmall)`);
  const [model, effort, modelWhenNull] = ROLES[role];
  return ["--model", settings[model] ?? settings[modelWhenNull], "--effort", settings[effort]];
};

/** Every problem of `given` against `keys` (named under `prefix`). DIR-D9: unknown keys too, own keys only. */
const problemsIn = (given, keys, prefix) =>
  Object.entries(given).flatMap(([key, value]) => {
    if (!Object.hasOwn(keys, key)) return [`unknown key ${prefix}${key}`];
    return keys[key].check(value) ? [] : [`${prefix}${key} must be ${keys[key].expected}`];
  });

const refused = (problems) => ({ ok: false, error: problems.join("; "), problems });

/**
 * DIR-R1: the settings from the file's text (undefined: no file). Returns { ok: true, settings } with every default
 * filled, or { ok: false, error, problems } naming every key at fault (DIR-D9: never a silent default for a typo), in one
 * text and one by one.
 */
export const parseSettings = (text) => {
  if (text === undefined) return { ok: true, settings: DEFAULT_SETTINGS };
  let raw;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    return refused([`not valid JSON: ${error.message}`]);
  }
  if (!isPlainObject(raw)) return refused(["the settings must be a JSON object"]);
  const { quota = {}, ...top } = raw;
  if (!isPlainObject(quota)) return refused(["quota must be an object"]);
  const problems = [...problemsIn(top, TOP_KEYS, ""), ...problemsIn(quota, QUOTA_KEYS, "quota.")];
  if (problems.length > 0) return refused(problems);
  return {
    ok: true,
    settings: { ...DEFAULT_SETTINGS, ...top, quota: { ...DEFAULT_SETTINGS.quota, ...quota } },
  };
};
