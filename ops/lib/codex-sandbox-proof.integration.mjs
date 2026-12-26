// The sandbox's proof (CUT-R8), run for real against a stand-in for codex that speaks to the proof's local model as
// codex does. The real codex answers it in the image's build. Prerequisite: none (a scratch folder, the loopback).
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const PROOF = readFileSync(fileURLToPath(new URL("./codex-sandbox-proof.mjs", import.meta.url)), "utf8");
const scratch = mkdtempSync(join(tmpdir(), "nbs-sandbox-proof-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

// Asks the model once, answers its call with the tool output "answer" computes from the call, and notes how it was started.
const standIn = (name, answer) => {
  const path = join(scratch, name);
  writeFileSync(path, `#!${process.execPath}
const { execFileSync } = require("node:child_process");
const { writeFileSync } = require("node:fs");
writeFileSync(${JSON.stringify(`${path}.json`)}, JSON.stringify({ args: process.argv.slice(2), home: process.env.CODEX_HOME }));
const url = process.argv.join(" ").match(/base_url="([^"]+)"/)[1] + "/responses";
const ask = async (input) => (await fetch(url, { method: "POST", body: JSON.stringify({ input }) })).text();
(async () => {
  const events = (await ask([{ type: "message" }])).split("\\n").filter((line) => line.startsWith("data: ")).map((line) => JSON.parse(line.slice(6)));
  const call = events.find((event) => event.item).item;
  const command = JSON.parse(call.input.match(/exec_command\\((\\{.*?\\})\\)/)[1]).cmd;
  const output = await (${answer})(command, execFileSync);
  await ask([{ type: "message" }, { type: "custom_tool_call_output", call_id: call.call_id, output }]);
})();
`);
  chmodSync(path, 0o755);
  return path;
};
// As the build runs it: the proof on standard input.
const prove = (codex, ...limit) => spawnSync(process.execPath, ["--input-type=module", "-", codex, ...limit], { input: PROOF, encoding: "utf8", env: { ...process.env, HOME: scratch } });

test("CUT-R8: a command run in a sandbox that refuses writes is the proof, read-only, without a question, in a throwaway Codex home", () => {
  // The refusal of the sandbox: the command's own `touch` fails.
  const codex = standIn("sandboxed", '(command, run) => run("bash", ["-c", "touch() { return 1; }; " + command], { encoding: "utf8" })');
  const result = prove(codex);
  assert.equal(result.status, 0, result.stderr);
  const { args, home } = JSON.parse(readFileSync(codex + ".json", "utf8"));
  assert.equal(args[args.indexOf("--sandbox") + 1], "read-only");
  assert.ok(args.includes('approval_policy="never"'));
  assert.ok(home && !existsSync(home), "its Codex home is gone: no identity is left in the image");
});

test("CUT-R8: a missing helper, a command run without a sandbox, or a command only quoted back is no proof", () => {
  const missing = prove(standIn("no-helper", '() => "failed to spawn code-mode host: host executable was not found"'));
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /host executable was not found/);
  assert.equal(prove(standIn("unconfined", '(command, run) => run("bash", ["-c", command], { encoding: "utf8" })')).status, 1);
  assert.equal(prove(standIn("quoted", "(command) => command")).status, 1);
});

test("CUT-R8: a codex that is missing, ends without running the command, or never ends is no proof", () => {
  const absent = prove(join(scratch, "absent"));
  assert.equal(absent.status, 1);
  assert.match(absent.stderr, /ENOENT/);
  const ended = join(scratch, "ended");
  writeFileSync(ended, "#!/bin/sh\necho 'no such option' >&2\nexit 2\n", { mode: 0o755 });
  const result = prove(ended);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /no such option/);
  const stuck = prove(standIn("stuck", "() => new Promise((resolve) => setTimeout(resolve, 60000))"), "1");
  assert.equal(stuck.status, 1);
  assert.match(stuck.stderr, /no answer after 1 s/);
  // A process that outlives codex, in a session of its own, and holds its streams: the limit still ends the proof.
  // Codex still there at the limit, then codex already ended.
  for (const [name, ending] of [["survivor", "wait"], ["orphan", "exit 0"]]) {
    const codex = join(scratch, name);
    writeFileSync(codex, `#!/bin/sh\nsetsid sleep 8 &\n${ending}\n`, { mode: 0o755 });
    const started = Date.now();
    const result = prove(codex, "1");
    assert.equal(result.status, 1, name);
    assert.match(result.stderr, /no answer after 1 s/, name);
    assert.ok(Date.now() - started < 6000, `${name}: ended at the limit, not with the survivor`);
  }
});
