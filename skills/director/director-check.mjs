// nbs-director check <folder> [--against <project>] (spec docs/specs/CUT-cut-and-review-once.md, CUT-R11, CUT-D23): every
// problem of a roadmap folder (roadmap.md, settings.json, cuts/), read with the loop's own parsers. With --against, of
// the project's director's folder as it would be with that folder installed (CUT-Q18), started items compared. It
// changes nothing and needs no running loop.
// Exit: 0 with the counts on stdout, then the items the install would remove, one a line (CUT-Q10); 1 with every problem
// on stderr, one a line; 2 on an argument it doesn't know.
import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { readTasks } from "./lib/files.mjs";
import { checkFolder, compareRoadmaps, oneLine } from "./lib/folder-check.mjs";
import { mergedTasks } from "./lib/merged.mjs";

const USAGE = "usage: nbs-director check <folder> [--against <project>]";

/** What `read` gives for the path as { value }; {} when nothing is there; { error } when it can't be read. */
const attempt = (read, path) => {
  try {
    return { value: read(path) };
  } catch (error) {
    if (error.code !== "ENOENT") return { error: error.message };
    return lstatSync(path, { throwIfNoEntry: false }) === undefined ? {} : { error: "a link to nothing" };
  }
};

const readText = (path) => {
  const { value, error } = attempt((file) => readFileSync(file, "utf8"), path);
  return { text: value, error };
};

/** The files of cuts/ in name order; one entry with the error when the folder itself can't be listed. */
const readCuts = (folder) => {
  const { value: names = [], error } = attempt((path) => readdirSync(path).sort(), folder);
  if (error !== undefined) return [{ name: "cuts/", error }];
  return names.map((name) => ({ name: `cuts/${name}`, ...readText(join(folder, name)) }));
};

/** The folder's files as checkFolder takes them; CUT-Q18: each name it lacks is read in `fallback`, when given. */
const readFolder = (folder, fallback) => {
  const from = (name) => {
    const isSent = lstatSync(join(folder, name), { throwIfNoEntry: false }) !== undefined;
    return join(isSent || fallback === undefined ? folder : fallback, name);
  };
  return { roadmap: readText(from("roadmap.md")), settings: readText(from("settings.json")), cuts: readCuts(from("cuts")) };
};

/** The arguments as { folder, project } (project: --against's, or undefined), or null. */
const parseArguments = ([folder, option, project, ...rest]) => {
  if (folder === undefined || folder === "" || folder.startsWith("-") || rest.length > 0) return null;
  if (option === undefined) return { folder };
  return option === "--against" && /^[A-Za-z0-9_-]+$/.test(project ?? "") ? { folder, project } : null;
};

/** CUT-D23: { problems, removed } of the roadmap `sent` against the project's own and its tasks. */
const compareWithProject = (sent, live, project) => {
  const { value: tasks, error } = attempt(readTasks, join(live, "tasks"));
  if (error !== undefined) return { problems: [`tasks/: ${error} (the started items can't be known)`], removed: [] };
  // CUT-Q19: main as last fetched: a check changes nothing. A merge not seen yet only refuses more.
  const merged = mergedTasks(join(homedir(), project), tasks, { fetch: false });
  return compareRoadmaps({ sent, live: readText(join(live, "roadmap.md")), started: new Set(Object.keys(tasks)), merged });
};

const main = (args) => {
  const parsed = parseArguments(args);
  if (parsed === null) {
    console.error(USAGE);
    return 2;
  }
  const { folder, project } = parsed;
  const live = project === undefined ? undefined : join(homedir(), "director", project);
  if (live !== undefined && !existsSync(live)) {
    console.error(`no director's folder: ${live}`);
    return 1;
  }
  const files = readFolder(folder, live);
  const { problems, counts } = checkFolder(files);
  const compared = live === undefined ? { problems: [], removed: [] } : compareWithProject(files.roadmap, live, project);
  if (problems.length + compared.problems.length > 0) {
    console.error([...problems, ...compared.problems.map(oneLine)].join("\n"));
    return 1;
  }
  // A contract: nbs director send installs only when it finds this line (SUCCESS_LINE, ops/lib/director-send-plan.ts).
  console.log(`roadmap folder checked: items ${counts.items}, chains ${counts.chains}, stop lines ${counts.stops}`);
  for (const { id, title, merged } of compared.removed) console.log(`removed from the roadmap${merged ? " (merged)" : ""}: ${id}: ${title}`);
  return 0;
};

process.exitCode = main(process.argv.slice(2));
