// nbs-director check <folder> (spec docs/specs/CUT-cut-and-review-once.md, CUT-R11): every problem of a roadmap folder
// (roadmap.md, settings.json, cuts/), read with the loop's own parsers. It changes nothing and needs no running loop.
// Exit: 0 with the counts on stdout; 1 with every problem on stderr, one a line; 2 on an argument it doesn't know.
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { checkFolder } from "./lib/folder-check.mjs";

const USAGE = "usage: nbs-director check <folder>";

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

const main = (args) => {
  const [folder] = args;
  if (args.length !== 1 || folder === "" || folder.startsWith("-")) {
    console.error(USAGE);
    return 2;
  }
  const { problems, counts } = checkFolder({
    roadmap: readText(join(folder, "roadmap.md")),
    settings: readText(join(folder, "settings.json")),
    cuts: readCuts(join(folder, "cuts")),
  });
  if (problems.length > 0) {
    console.error(problems.join("\n"));
    return 1;
  }
  console.log(`roadmap folder checked: items ${counts.items}, chains ${counts.chains}, stop lines ${counts.stops}`);
  return 0;
};

process.exitCode = main(process.argv.slice(2));
