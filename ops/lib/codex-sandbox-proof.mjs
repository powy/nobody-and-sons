// The sandbox's proof (CUT-R8): run as the agent by the base image's build, on standard input, it shows that Codex
// can run a command in its sandbox, through its helper program, without being signed in.
// Codex runs a model's commands through the helper, and still ends well when it is missing (`codex sandbox` doesn't
// use it at all). So this script plays the model, on the loopback: it asks for one command and reads what came back.
//
// Usage: node codex-sandbox-proof.mjs <codex> [<limit in seconds>]   exit 0: proved; 1: not, the reason on stderr
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

/** A model that Codex drives through its helper (its "code mode"): the call below is refused for any other. */
const MODEL = "gpt-6.2-sol";
// The agent may write in its home, so only the sandbox refuses this; the shell computes 42, so a command quoted back is no proof.
const COMMAND = `touch "${homedir()}/.nbs-sandbox-proof" 2>/dev/null || echo refused-$((6*7))`;
const EXPECTED = "refused-42";
const CALL = { type: "custom_tool_call", id: "call", call_id: "call", name: "exec", input: `text(await tools.exec_command(${JSON.stringify({ cmd: COMMAND })}));` };
const GOODBYE = { type: "message", id: "end", role: "assistant", content: [{ type: "output_text", text: "done" }] };

const [codex, limitSeconds = "60"] = process.argv.slice(2);

const outputsOf = (body) => JSON.parse(body).input.filter((item) => item.type.endsWith("_output")).map((item) => JSON.stringify(item.output));

// One turn of the model, as the Responses API streams it.
const turn = (item) =>
  [
    { type: "response.created", response: { id: "proof" } },
    { type: "response.output_item.done", output_index: 0, item },
    { type: "response.completed", response: { id: "proof", usage: { input_tokens: 0, output_tokens: 0, total_tokens: 0 } } },
  ].map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join("");

/** Serves the stand-in model; `onOutputs` gets what each request says the commands answered. */
const serveModel = (onOutputs) =>
  new Promise((resolve) => {
    const server = createServer(async (request, response) => {
      const chunks = await request.toArray();
      if (request.method !== "POST") return response.writeHead(404).end();
      const outputs = outputsOf(Buffer.concat(chunks).toString("utf8"));
      onOutputs(outputs);
      response.writeHead(200, { "content-type": "text/event-stream" }).end(turn(outputs.length ? GOODBYE : CALL));
    });
    server.listen(0, "127.0.0.1", () => resolve(server));
  });

/** Runs codex once against the model at `port`; resolves with what it printed, and why it didn't end if it didn't. */
const runCodex = (port, codexHome) =>
  new Promise((resolve) => {
    const provider = `model_providers.proof={name="proof",base_url="http://127.0.0.1:${port}",wire_api="responses"}`;
    const args = ["exec", "--skip-git-repo-check", "--ephemeral", "--sandbox", "read-only", "--cd", codexHome, "--model", MODEL, "-c", 'approval_policy="never"', "-c", 'model_provider="proof"', "-c", provider, "prove the sandbox"];
    const child = spawn(codex, args, { env: { ...process.env, CODEX_HOME: codexHome }, stdio: ["ignore", "pipe", "pipe"], timeout: Number(limitSeconds) * 1000, killSignal: "SIGKILL" });
    const printed = [];
    for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => printed.push(chunk));
    child.on("error", (error) => resolve(error.message));
    child.on("close", (_code, signal) => resolve(`${Buffer.concat(printed).toString("utf8")}${signal ? `\nno answer after ${limitSeconds} s` : ""}`));
  });

// A throwaway home: Codex writes an installation id in its own, which every VM made from the image would share (IMG-R7).
const codexHome = mkdtempSync(join(tmpdir(), "nbs-sandbox-proof-"));
const answered = [];
const server = await serveModel((outputs) => answered.push(...outputs));
const printed = await runCodex(server.address().port, codexHome);
server.closeAllConnections();
server.close();
rmSync(codexHome, { recursive: true, force: true });
if (!answered.some((output) => output.includes(EXPECTED))) {
  console.error(`${printed}\nthe command answered: ${answered.join(" ") || "nothing"}`);
  process.exitCode = 1;
}
