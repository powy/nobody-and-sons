// Test support: every test that runs tmux goes through here (goals 2026-12-07, "tmux in tests").
// Inside a tmux session tmux follows $TMUX, the current server's socket, and ignores TMUX_TMPDIR: a test's
// `kill-server` once killed the director's own server. So a test's tmux always names its own socket (-S or -L),
// runs without TMUX and TMUX_PANE, and never touches the director's session. Not a test file itself.
import { spawn, spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { isAbsolute, relative } from "node:path";
import { directorSession } from "./nbs-vm-plan.mjs";

const DIRECTOR_SESSION = directorSession("nobody-and-sons");

// The live servers' sockets: tmux's own folder for this user (where -L names and the default socket live).
const liveSocketFolder = () => `${process.env.TMUX_TMPDIR || "/tmp"}/tmux-${process.getuid()}`;
const inside = (folder, path) => {
  const rest = relative(folder, path);
  return rest === "" || (!rest.startsWith("..") && !isAbsolute(rest));
};

/** The environment without the variables that tie tmux to the server the test runs in. */
export const withoutTmux = (env) => Object.fromEntries(Object.entries(env).filter(([key]) => key !== "TMUX" && key !== "TMUX_PANE"));

/** Why these tmux arguments are refused, or null: a socket must come first, and the director's session is never named. */
export const tmuxArgsRefusal = (args) => {
  const [flag, value] = args;
  if ((flag !== "-S" && flag !== "-L") || !value) return `tmux in a test must name its own socket first (-S <file> or -L <name>): ${args.join(" ")}`;
  if (flag === "-L" && value === "default") return "tmux in a test never uses the default server (-L default)";
  if (flag === "-S" && (!isAbsolute(value) || inside(liveSocketFolder(), value) || !inside(tmpdir(), value))) return `a test's tmux socket is a file of its own scratch folder under ${tmpdir()}, never in ${liveSocketFolder()}: ${value}`;
  if (args.some((arg) => arg.replace(/^=/, "") === DIRECTOR_SESSION)) return `a test never touches the session ${DIRECTOR_SESSION}`;
  return null;
};

/** Why a shell script is refused, or null: each tmux call in it names a socket, and it never names the director's session. */
export const tmuxScriptRefusal = (script) => {
  const calls = [...script.matchAll(/(^|[\s;&|(`])tmux(?=[\s;]|$)/gm)];
  const bare = calls.find((call) => !/^\s+-[SL]\s+\S/.test(script.slice(call.index + call[0].length)));
  if (bare) return `tmux in a test's script must name its own socket (-S or -L): …${script.slice(bare.index, bare.index + 60)}`;
  if (script.includes(DIRECTOR_SESSION)) return `a test's script never touches the session ${DIRECTOR_SESSION}`;
  return null;
};

const refuseIf = (refusal) => {
  if (refusal) throw new Error(refusal);
};

/** tmux with the test's own socket, outside any tmux session. */
export const runTmux = (args, env) => {
  refuseIf(tmuxArgsRefusal(args));
  return spawnSync("tmux", args, { env: withoutTmux(env), encoding: "utf8" });
};

/** A shell script that calls tmux, run by bash once checked, outside any tmux session. */
export const runTmuxScript = (script, env, timeout) => {
  refuseIf(tmuxScriptRefusal(script));
  return spawnSync("bash", ["-c", script], { env: withoutTmux(env), encoding: "utf8", timeout });
};

/** The same, started without waiting (a test that closes its pipe midway), checked first. */
export const spawnTmuxScript = (script, env) => {
  refuseIf(tmuxScriptRefusal(script));
  return spawn("bash", ["-c", script], { env: withoutTmux(env), stdio: ["ignore", "pipe", "pipe"] });
};
