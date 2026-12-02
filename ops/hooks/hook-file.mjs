/**
 * Content of the installed pre-receive hook: the hook's source with its first line replaced by a
 * shebang to the given Node (ADR-0004: the factory's Node, called by absolute path).
 * @param {string} source content of ops/hooks/pre-receive.mjs, starting with a `#!` line
 * @param {string} nodePath absolute path of the node binary
 */
export const hookFileContent = (source, nodePath) => {
  if (!source.startsWith("#!")) throw new Error("hook source must start with a #! line");
  return `#!${nodePath}\n${source.slice(source.indexOf("\n") + 1)}`;
};
