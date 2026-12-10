// REV-S3: which branches can be a base for stacking (spec docs/specs/REV-continuous-review.md, REV-R6). Pure.

/** REV-R6: a spec's `Status:` header value (docs/specs/_template.md), or undefined. */
export const specStatus = (_text) => {
  throw new Error("not built yet");
};

/**
 * REV-R6: whether a branch is a spec waiting for approval, from what it changes against main ({ status, path },
 * git's A/M/…) and each spec's Status on main (statusOnMain(path), undefined when absent).
 */
export const specWaits = (_changes, _statusOnMain) => {
  throw new Error("not built yet");
};
