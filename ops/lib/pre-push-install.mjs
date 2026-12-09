// The install of the checkout's pre-push guard (docs/todo.md; ops/hooks/pre-push.mjs): pure, read by
// ops/install-pre-push.mjs. The guard is copied from the checkout's main, never linked into the working tree: an old
// commit would have no hook (Git then skips it silently), and an agent's branch could change it and run as the user.

/** The line that marks the wrapper as the factory's: a pre-push hook without it is never replaced. */
export const WRAPPER_MARK = "# nbs pre-push guard";

const shellQuote = (text) => `'${text.replaceAll("'", `'\\''`)}'`;

/**
 * The shell wrapper Git runs as hooks/pre-push: the Node that installed it, else `node` on PATH, else a refusal (an
 * absent Node never lets a push through unchecked).
 * @param {string} nodePath absolute path of the installing Node
 */
export const wrapperText = (nodePath) => `#!/bin/sh
${WRAPPER_MARK}: installed by ops/install-pre-push.mjs from main; run it again after main changes ops/hooks/pre-push.mjs
hook="$(dirname "$0")/pre-push.mjs"
if [ -x ${shellQuote(nodePath)} ]; then exec ${shellQuote(nodePath)} "$hook" "$@"; fi
if command -v node >/dev/null 2>&1; then exec node "$hook" "$@"; fi
echo "pre-push: no node to run the guard (installed with ${nodePath}): the push is refused" >&2
exit 1
`;

/**
 * What the install does.
 * @param {{hooksDir: string, gitDir: string, hookSource: string|null, wrapper: {kind: "none"|"file"|"other", text?: string, executable?: boolean},
 *   installedHook: string|null, nodePath: string}} facts
 *   hookSource: ops/hooks/pre-push.mjs on main (null when main has none); wrapper: the current hooks/pre-push ("other"
 *   for a link or anything not a file); installedHook: the current hooks/pre-push.mjs; gitDir: the checkout's common
 *   Git folder (a hooks folder outside it, core.hooksPath shared by other repos, is refused)
 * @returns {{ok: true, actions: {path: string, content: string, mode: number, why: string}[]} | {ok: false, error: string}}
 */
export const planPrePushInstall = ({ hooksDir, gitDir, hookSource, wrapper, installedHook, nodePath }) => {
  if (!hooksDir.startsWith(`${gitDir}/`)) {
    return { ok: false, error: `Git's hooks folder ${hooksDir} (core.hooksPath) is outside this checkout's ${gitDir}: other repos may use it, and the guard would refuse main toward GitHub in each of them; nothing was changed` };
  }
  if (hookSource === null) return { ok: false, error: "main has no ops/hooks/pre-push.mjs (read from refs/heads/main): merge the guard first, then run this again" };
  const wrapperPath = `${hooksDir}/pre-push`;
  if (wrapper.kind === "other" || (wrapper.kind === "file" && !wrapper.text.includes(WRAPPER_MARK))) {
    return { ok: false, error: `${wrapperPath} is a hook that isn't the factory's guard: move it aside yourself (the earlier link to ops/hooks/pre-push.mjs too) (nothing was changed), then run this again` };
  }
  const wanted = wrapperText(nodePath);
  return {
    ok: true,
    actions: [
      ...(installedHook === hookSource ? [] : [{ path: `${hooksDir}/pre-push.mjs`, content: hookSource, mode: 0o644, why: installedHook === null ? "the guard, copied from main" : "the guard, updated from main" }]),
      ...(wrapper.kind === "file" && wrapper.text === wanted && wrapper.executable ? [] : [{ path: wrapperPath, content: wanted, mode: 0o755, why: "the wrapper Git runs" }]),
    ],
  };
};
