// RMT-D13, UI-D10: runs one command of the page and passes its output on to the server. The command writes to this
// process, which outlives the server: with a pipe straight to the server, a crash of the server would end the command
// at its next line (EPIPE), perhaps between two steps. Leads the command's process group (ui-server.mjs, runChild).
// Usage: node ui-relay.ts <command> [<argument>…]   (by the server only)
import { spawn } from "node:child_process";

const [command, ...args] = process.argv.slice(2);
// Once the server is gone its output goes nowhere; the command goes on.
for (const stream of [process.stdout, process.stderr]) stream.on("error", () => {});
const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"] });
child.stdout.on("data", (chunk) => process.stdout.write(chunk));
child.stderr.on("data", (chunk) => process.stderr.write(chunk));
// A stop is sent to the whole group (UI-D9): the command decides how it ends, and this process ends with it.
for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"] as const) process.on(signal, () => {});
child.on("error", (error) => {
  console.error(error.message);
  process.exitCode = 127;
});
child.on("close", (status, signal) => {
  if (status !== null) process.exitCode = status;
  else if (signal !== null) {
    process.removeAllListeners(signal);
    process.kill(process.pid, signal);
  }
});
