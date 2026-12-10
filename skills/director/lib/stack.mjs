// REV-S3: which branches can be a base for stacking (spec docs/specs/REV-continuous-review.md, REV-R6, REV-Q3). Pure.

/** REV-R6: a spec's `Status:` header value (docs/specs/_template.md), or undefined. */
export const specStatus = (text) => text.match(/^Status:[ \t]*(.*?)[ \t]*$/m)?.[1];

const isSpec = (path) => path.startsWith("docs/specs/") && path.endsWith(".md") && !path.endsWith("/_template.md");

/**
 * REV-R6: whether a branch is a spec waiting for approval, from what it changes against main ({ status, path },
 * git's A/M/…) and each spec's Status on main (statusOnMain(path), undefined when absent): it adds a spec, or changes
 * one still at draft on main. A spec renamed into docs/specs/ counts as added; one it deletes doesn't. A slice's edit
 * of an approved spec (its Slices table) doesn't count.
 */
export const specWaits = (changes, statusOnMain) =>
  changes.some(({ status, path }) => {
    if (!isSpec(path) || status.startsWith("D")) return false;
    return status.startsWith("A") || status.startsWith("R") || /^draft\b/i.test(statusOnMain(path) ?? "");
  });

/** REV-R6: `git diff --name-status` output as { status, path }, a rename's path being its new one. */
export const parseNameStatus = (text) =>
  text
    .split("\n")
    .filter(Boolean)
    .map((line) => line.split("\t"))
    .map((fields) => ({ status: fields[0], path: fields.at(-1) }));
