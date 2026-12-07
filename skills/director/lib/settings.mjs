// The director's settings (spec docs/specs/DIR-director.md, DIR-R1): ~/director/<project>/settings.json, written by
// the user or the host. Every key is optional and takes its default; a change applies from the next task.

export const DEFAULT_SETTINGS = Object.freeze({
  quota: Object.freeze({ fiveHourPercent: 80, weekPercent: 80, weeklyPacePercentPerDay: 18 }),
  maxConcurrentTasks: 1,
  keepGoing: false,
  unreviewedLimit: 20,
});

const isPlainObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
const isPercent = (value) => typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100;
const isWholeFrom = (minimum) => (value) => Number.isInteger(value) && value >= minimum;
const isBoolean = (value) => typeof value === "boolean";

const QUOTA_KEYS = { fiveHourPercent: isPercent, weekPercent: isPercent, weeklyPacePercentPerDay: isPercent };
const TOP_KEYS = { maxConcurrentTasks: isWholeFrom(1), keepGoing: isBoolean, unreviewedLimit: isWholeFrom(0) };

const EXPECTED = {
  fiveHourPercent: "a percentage from 0 to 100",
  weekPercent: "a percentage from 0 to 100",
  weeklyPacePercentPerDay: "a percentage from 0 to 100",
  maxConcurrentTasks: "a whole number from 1",
  keepGoing: "true or false",
  unreviewedLimit: "a whole number from 0",
};

/** The first problem of `given` against `checks` (keys under `prefix`), or undefined. DIR-D9: unknown keys too. */
const problemIn = (given, checks, prefix) => {
  for (const [key, value] of Object.entries(given)) {
    if (!(key in checks)) return `unknown key ${prefix}${key}`;
    if (!checks[key](value)) return `${prefix}${key} must be ${EXPECTED[key]}`;
  }
  return undefined;
};

/**
 * DIR-R1: the settings from the file's text (undefined: no file). Returns { ok: true, settings } with every default
 * filled, or { ok: false, error } naming the key at fault (DIR-D9: never a silent default for a typo).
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
  const problem = problemIn(top, { ...TOP_KEYS, quota: () => true }, "") ?? problemIn(quota, QUOTA_KEYS, "quota.");
  if (problem) return { ok: false, error: problem };
  return {
    ok: true,
    settings: { ...DEFAULT_SETTINGS, ...top, quota: { ...DEFAULT_SETTINGS.quota, ...quota } },
  };
};
