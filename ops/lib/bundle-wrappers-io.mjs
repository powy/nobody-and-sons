// What the bundle wrappers do, as factory (ADR-0015, PRM-S0, PRM-D11): take the user's main.bundle into the mailbox's
// main, fast-forward only, objects checked; bundle the mailbox's refs for the user. Every path from workspacePaths (the
// root-owned config); every file in a drop reached through the drop's open descriptor, never its name again, so a link
// or a folder swapped in by the workspace's owner is never followed.
import { spawnSync } from "node:child_process";
import { closeSync, constants, fchmodSync, fstatSync, openSync, readSync, renameSync, rmSync } from "node:fs";
import { workspacePaths } from "./layout.mjs";
import { SECURE_PATH } from "./host.mjs";

// git as factory: an explicit environment (nothing of the caller's: no GIT_*, no config but the mailbox's), from /.
const GIT_ENV = { PATH: SECURE_PATH, LANG: "C.UTF-8", HOME: "/nonexistent", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_TERMINAL_PROMPT: "0" };
const git = (args, stdio = ["ignore", "pipe", "pipe"]) => spawnSync("git", args, { cwd: "/", encoding: "utf8", env: GIT_ENV, stdio, maxBuffer: 16 * 1024 * 1024 });

const failed = (result) => (result.error ? result.error.message : String(result.stderr || result.stdout || "").trim().split("\n").slice(-3).join(" / "));

const withDescriptor = (open, use) => {
  const descriptor = open();
  try {
    return use(descriptor);
  } finally {
    closeSync(descriptor);
  }
};

/** A drop folder, opened without following a link: its descriptor, or an Error saying why not. */
const openDrop = (path, missing) => {
  try {
    const descriptor = openSync(path, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
    return descriptor;
  } catch (error) {
    if (error.code === "ENOENT") throw new Error(`no ${path}: ${missing}`);
    if (error.code === "ELOOP" || error.code === "ENOTDIR") throw new Error(`${path} is not a folder (a link?): refused`);
    throw error;
  }
};
const inDrop = (descriptor, name) => `/proc/self/fd/${descriptor}/${name}`;

/** Most bytes of a bundle's header (its refs): far above a main-only bundle's few lines. */
export const BUNDLE_HEADER_MAX_BYTES = 64 * 1024;
const ORIGIN_MAIN = "refs/remotes/origin/main";
const OID = /^[0-9a-f]{40}$/;

/**
 * A bundle's header, read byte by byte from the descriptor so that its offset is left at the pack (pure but for the
 * reads). v2, or v3 with only object-format=sha1. Returns {refs: Map, prerequisites: [oid]} or throws.
 */
const readBundleHeader = (descriptor) => {
  const bytes = [];
  const one = Buffer.alloc(1);
  while (bytes.length < BUNDLE_HEADER_MAX_BYTES) {
    if (readSync(descriptor, one, 0, 1, null) !== 1) throw new Error("the bundle ends inside its header");
    bytes.push(one[0]);
    if (one[0] === 0x0a && bytes.length >= 2 && bytes[bytes.length - 2] === 0x0a) return parseBundleHeader(Buffer.from(bytes).toString("utf8"));
  }
  throw new Error(`the bundle's header is longer than ${BUNDLE_HEADER_MAX_BYTES} bytes`);
};

export const parseBundleHeader = (text) => {
  const [signature, ...lines] = text.split("\n").slice(0, -2);
  if (signature !== "# v2 git bundle" && signature !== "# v3 git bundle") throw new Error("not a git bundle (v2 or v3)");
  const refs = new Map();
  const prerequisites = [];
  for (const line of lines) {
    if (line.startsWith("@")) {
      if (signature === "# v3 git bundle" && line === "@object-format=sha1") continue;
      throw new Error(`unsupported bundle capability: ${line}`);
    }
    const [oid, name] = line.startsWith("-") ? [line.slice(1).split(" ")[0], null] : line.split(" ");
    if (!OID.test(oid)) throw new Error(`not a bundle line: ${JSON.stringify(line)}`);
    if (name === null) prerequisites.push(oid);
    else refs.set(name, oid);
  }
  return { refs, prerequisites };
};

/**
 * ADR-0015: the user's main.bundle into the mailbox's main. git 2.43 (Ubuntu 24.04 LTS) does not check a bundle's
 * objects on fetch (fetch.fsckObjects is honoured for bundles only from 2.46), so the pack is indexed here with
 * index-pack --strict (every object and link checked), then main moves to the bundle's origin/main only when it
 * descends from the current main (a fast-forward), with update-ref's old-value check. No other ref, no tag. The bundle
 * is read from the descriptor opened here, never by name.
 */
const takeFromBundle = (paths, bundle) => {
  const header = readBundleHeader(bundle);
  const incoming = header.refs.get(ORIGIN_MAIN);
  if (!incoming) return { ok: false, error: `${paths.mainBundle} holds no ${ORIGIN_MAIN}` };
  const missing = header.prerequisites.filter((oid) => git(["--git-dir", paths.mailbox, "cat-file", "-e", `${oid}^{commit}`]).status !== 0);
  if (missing.length) return { ok: false, error: `main not taken: the bundle needs commits the mailbox lacks (${missing.join(", ")}): write it from the mailbox's main (nbs pr --sync)` };
  const indexed = git(["--git-dir", paths.mailbox, "index-pack", "--stdin", "--strict", "--fix-thin"], [bundle, "pipe", "pipe"]);
  if (indexed.status !== 0) return { ok: false, error: `main not taken: the bundle's objects fail git's checks: ${failed(indexed)}` };
  // The pack is now in the mailbox; refused below (not a fast-forward), its objects stay unreachable until gc prunes them.
  const current = git(["--git-dir", paths.mailbox, "rev-parse", "--verify", "--quiet", "refs/heads/main"]);
  const old = current.status === 0 ? current.stdout.trim() : null;
  if (old === incoming) return { ok: true };
  if (old) {
    const ancestor = git(["--git-dir", paths.mailbox, "merge-base", "--is-ancestor", old, incoming]);
    if (ancestor.status === 1) return { ok: false, error: `main not taken: ${incoming} is not a fast-forward of ${old} (rejected)` };
    if (ancestor.status !== 0) return { ok: false, error: `main not taken: ${failed(ancestor)}` };
  }
  const updated = git(["--git-dir", paths.mailbox, "update-ref", "-m", "nbs take-main (ADR-0015)", "refs/heads/main", incoming, old ?? "0".repeat(40)]);
  return updated.status === 0 ? { ok: true } : { ok: false, error: `main not taken: ${failed(updated)}` };
};

/** ADR-0015: the user's main.bundle into the mailbox's main (takeFromBundle). Returns {ok, error?}. */
export const takeMain = (config, project) => {
  const paths = workspacePaths(config, project);
  try {
    return withDescriptor(
      () => openDrop(paths.userDrop, "the user's drop is made by add-project"),
      (drop) =>
        withDescriptor(
          () => {
            try {
              return openSync(inDrop(drop, "main.bundle"), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
            } catch (error) {
              if (error.code === "ENOENT") throw new Error(`no ${paths.mainBundle}: nbs pr --sync writes it first`);
              if (error.code === "ELOOP") throw new Error(`${paths.mainBundle} is not a regular file (a link)`);
              throw error;
            }
          },
          (bundle) => (fstatSync(bundle).isFile() ? takeFromBundle(paths, bundle) : { ok: false, error: `${paths.mainBundle} is not a regular file` }),
        ),
    );
  } catch (error) {
    return { ok: false, error: error.message };
  }
};

/**
 * ADR-0015: every ref of the mailbox into factory's drop, branches.bundle (640): written aside through the drop's
 * descriptor, then renamed. The drop must be a real folder of this account.
 */
export const bundleBranches = (config, project) => {
  const paths = workspacePaths(config, project);
  const refs = git(["--git-dir", paths.mailbox, "for-each-ref", "--count=1", "--format=%(refname)"]);
  if (refs.status !== 0) return { ok: false, error: `the mailbox can't be read: ${failed(refs)}` };
  if (!refs.stdout.trim()) return { ok: false, error: `the mailbox ${paths.mailbox} has no branch yet: nothing to bundle` };
  try {
    return withDescriptor(
      () => openDrop(paths.factoryDrop, "add-project makes it"),
      (drop) => {
        const stat = fstatSync(drop);
        if (stat.uid !== process.geteuid()) return { ok: false, error: `${paths.factoryDrop} is not this account's: refused` };
        const temporary = inDrop(drop, "branches.bundle.new");
        rmSync(temporary, { force: true });
        const created = withDescriptor(
          () => openSync(temporary, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o640),
          (out) => {
            fchmodSync(out, 0o640);
            return git(["--git-dir", paths.mailbox, "bundle", "create", "--quiet", "-", "--all"], ["ignore", out, "pipe"]);
          },
        );
        if (created.status !== 0) {
          rmSync(temporary, { force: true });
          return { ok: false, error: `no bundle: ${failed(created)}` };
        }
        renameSync(temporary, inDrop(drop, "branches.bundle"));
        return { ok: true };
      },
    );
  } catch (error) {
    return { ok: false, error: error.message };
  }
};
