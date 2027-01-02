// The branches that change only documents (spec docs/specs/CHK-full-checks.md, CHK-R2, CHK-R4, CHK-D13): they get the light
// check where another gets the full one, and never the big tests. Pure: stack-read.mjs asks git for the changed paths.
import { matchesGlob } from "node:path";

/** What a document is, for a project that gives no list of its own (`documentPaths`). */
const DOCUMENT_PATHS = ["docs/**", "**/*.md", "**/*.txt"];
/** The .txt files that are code, by their name or their folder's: never documents, wherever they are and whatever the list says. */
const CODE_TEXT_FILES = ["**/requirements*.txt", "**/constraints*.txt", "**/requirements/**/*.txt", "**/constraints/**/*.txt", "**/CMakeLists.txt"];

// matchesGlob's * and ** pass over names that start with a dot, the path's and the pattern's alike: written without it here.
const withoutDots = (path) => path.replace(/(^|\/)\./g, "$1\u0001");
const matchesAny = (path, patterns) => patterns.some((pattern) => matchesGlob(withoutDots(path), withoutDots(pattern)));

/** Whether a value of the setting is a pattern that can match a path as git names it, from the repository's root. */
export const isPathPattern = (value) => typeof value === "string" && value.trim() !== "" && !/^(\/|!|\.\/)/.test(value);

/**
 * CHK-D13: whether a branch that changes these paths changes only documents. `paths`: both sides of a rename; null when git
 * can't tell, which counts as code, as no path at all does.
 */
export const changesOnlyDocuments = (paths, patterns = DOCUMENT_PATHS) =>
  paths !== null && paths.length > 0 && paths.every((path) => matchesAny(path, patterns) && !matchesAny(path, CODE_TEXT_FILES));

/** The paths of `git diff --name-status --no-renames -z`: a status, then its path, each ended by a NUL. Not --name-only: git() trims its output, and a first path may start with a space. */
export const changedPaths = (text) => text.split("\0").filter((_, index) => index % 2 === 1);

/** What the records say of a check that such a branch doesn't need. */
export const NOT_NEEDED = "not needed, documents only";

/** CHK-D13: the checks record's note for such a branch; `note`: what else is known of the light check that ran. */
export const documentsNote = (note) => `full check: ${NOT_NEEDED}${note === undefined ? "" : `; light check: ${note.replace(/^(full|light) check: /, "")}`}`;
