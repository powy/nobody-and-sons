// Files of the director's folder, shared by the loop, the full check's helper and the check of a roadmap folder: I/O.
import { existsSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** A file's text, or undefined when it isn't there. */
export const readIfPresent = (path) => (existsSync(path) ? readFileSync(path, "utf8") : undefined);

/** A file written whole: a temporary file renamed over it, so the hourly copy never takes half of it (PRM-D19). */
// Its temporary file is an .nbs- file at the folder's top: never committed, nor taken for a change from outside, if a
// crash leaves it (review).
export const writeWhole = (folder, path, data) => {
  const temporary = join(folder, `.nbs-write-${process.pid}.tmp`);
  writeFileSync(temporary, data);
  renameSync(temporary, path);
};

/** The task state files of a tasks/ folder, by task id; none when the folder isn't there. Throws on one that is no JSON. */
export const readTasks = (tasksFolder) =>
  existsSync(tasksFolder)
    ? Object.fromEntries(
        readdirSync(tasksFolder)
          .filter((name) => name.endsWith(".json") && !name.endsWith(".outcome.json"))
          .map((name) => JSON.parse(readFileSync(join(tasksFolder, name), "utf8")))
          .map((task) => [task.id, task]),
      )
    : {};
