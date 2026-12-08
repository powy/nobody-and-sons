// The director's settings (spec docs/specs/DIR-director.md, DIR-R1): ~/director/<project>/settings.json, written by
// the user or the host. Every key is optional and takes its default; a change applies from the next task.

export const DEFAULT_SETTINGS = Object.freeze({
  quota: Object.freeze({ fiveHourPercent: 80, weekPercent: 80, weeklyPacePercentPerDay: 18 }),
  maxConcurrentTasks: 1,
  keepGoing: false,
  unreviewedLimit: 20,
  // DIR-R11 (S2a): a session's time limit in hours, failed attempts before a task is blocked, and the shell command
  // that checks a done branch before its push (null: the session's own done is enough, DIR-D13).
  taskHours: 3,
  maxAttempts: 2,
  checkCommand: null,
});

const isPlainObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
const isPercent = (value) => typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100;
const isWholeFrom = (minimum) => (value) => Number.isInteger(value) && value >= minimum;
const isBoolean = (value) => typeof value === "boolean";
const isPositive = (value) => typeof value === "number" && Number.isFinite(value) && value > 0;
const isCommandOrNull = (value) => value === null || (typeof value === "string" && value.trim() !== "");

const PERCENT = { check: isPercent, expected: "a percentage from 0 to 100" };
const QUOTA_KEYS = { fiveHourPercent: PERCENT, weekPercent: PERCENT, weeklyPacePercentPerDay: PERCENT };
const TOP_KEYS = {
  maxConcurrentTasks: { check: isWholeFrom(1), expected: "a whole number from 1" },
  keepGoing: { check: isBoolean, expected: "true or false" },
  unreviewedLimit: { check: isWholeFrom(0), expected: "a whole number from 0" },
  taskHours: { check: isPositive, expected: "a number above 0" },
  maxAttempts: { check: isWholeFrom(1), expected: "a whole number from 1" },
  checkCommand: { check: isCommandOrNull, expected: "a shell command, or null" },
};

/** Every problem of `given` against `keys` (named under `prefix`). DIR-D9: unknown keys too, own keys only. */
const problemsIn = (given, keys, prefix) =>
  Object.entries(given).flatMap(([key, value]) => {
    if (!Object.hasOwn(keys, key)) return [`unknown key ${prefix}${key}`];
    return keys[key].check(value) ? [] : [`${prefix}${key} must be ${keys[key].expected}`];
  });

/**
 * DIR-R1: the settings from the file's text (undefined: no file). Returns { ok: true, settings } with every default
 * filled, or { ok: false, error } naming every key at fault (DIR-D9: never a silent default for a typo).
 */
export const parseSettings = (text) => {
  if (text === undefined) return { ok: true, settings: DEFAULT_SETTINGS };
  let raw;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    return { ok: false, error: `not valid JSON: ${error.message}` };
  }
  if (!isPlainObject(raw)) return { ok: false, error: "the settings must be a JSON object" };
  const { quota = {}, ...top } = raw;
  if (!isPlainObject(quota)) return { ok: false, error: "quota must be an object" };
  const problems = [...problemsIn(top, TOP_KEYS, ""), ...problemsIn(quota, QUOTA_KEYS, "quota.")];
  if (problems.length > 0) return { ok: false, error: problems.join("; ") };
  return {
    ok: true,
    settings: { ...DEFAULT_SETTINGS, ...top, quota: { ...DEFAULT_SETTINGS.quota, ...quota } },
  };
};
