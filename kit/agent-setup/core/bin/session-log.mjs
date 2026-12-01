#!/usr/bin/env node
// session-log — hook for coding agents: logs prompts, replies, questions/answers, tool and permission events.
// Usage (from a tool's hook config): node session-log.mjs --tool <claude|codex|antigravity|vibe> [--event <name>]
//   --event is only needed when the tool doesn't put the event name in the payload (Antigravity).
//
// Writes, per session, to ${AGENT_LOG_DIR:-~/.agent-workflow/logs}/<repo>/sessions/:
//   <date>_<tool>_<session>.jsonl            every hook payload, raw (complete, whatever the tool's format)
//   <date>_<tool>_<session>.md               readable log
//   <date>_<tool>_<session>.transcript.jsonl copy of the tool's own transcript, refreshed when the session or turn ends
// Never blocks the agent: always exits 0.
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { execFileSync } from "node:child_process";

const argValue = (name) => {
  const index = process.argv.indexOf(name);
  return index > -1 ? process.argv[index + 1] : undefined;
};
const tool = argValue("--tool") ?? "unknown";
const eventOverride = argValue("--event");

const pad = (n) => String(n).padStart(2, "0");
const now = new Date();
const date = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
const time = `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;

const oneLine = (value, max = 300) => {
  const text = typeof value === "string" ? value : JSON.stringify(value ?? "");
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
};

const summarizeToolInput = (input = {}) =>
  oneLine(input.command ?? input.CommandLine ?? input.file_path ?? input.path ?? input.url ?? input.pattern ?? input);

const repoName = (cwd) => {
  try {
    const top = execFileSync("git", ["rev-parse", "--show-toplevel"], {
      cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    return basename(top);
  } catch {
    return basename(cwd || process.cwd());
  }
};

// One normalized shape for every tool's payload.
const normalize = (raw) => ({
  event: eventOverride ?? raw.hook_event_name ?? "unknown",
  session: String(raw.session_id ?? raw.conversationId ?? "unknown"),
  cwd: raw.cwd ?? raw.workspacePaths?.[0],
  transcript: raw.transcript_path ?? raw.transcriptPath,
  prompt: raw.prompt ?? raw.user_prompt,
  lastUserInput: raw.lastUserInput,
  reply: raw.last_assistant_message,
  toolName: raw.tool_name ?? raw.toolCall?.name,
  toolInput: raw.tool_input ?? raw.toolCall?.args,
  toolResponse: raw.tool_response ?? raw.tool_output_text,
  error: raw.error ?? raw.tool_error,
  agentType: raw.agent_type,
  source: raw.source,
  reason: raw.reason ?? raw.terminationReason,
  notification: raw.message,
  notificationType: raw.notification_type,
});

const render = (e) => {
  const who = e.agentType ? `${tool} (subagent: ${e.agentType})` : tool;
  switch (e.event) {
    case "UserPromptSubmit":
      return `\n## ${time} — You\n\n${e.prompt ?? ""}\n`;
    case "PreInvocation": // Antigravity: a new turn, carrying the latest user input
      return e.lastUserInput ? `\n## ${time} — You\n\n${e.lastUserInput}\n` : null;
    case "Stop":
    case "SubagentStop":
      if (e.reply) return `\n## ${time} — ${who}\n\n${e.reply}\n`;
      return e.reason ? `- ${time} turn ended (${e.reason}); full reply in the transcript copy\n` : null;
    case "post_agent_turn": // Vibe
      return `- ${time} turn ended; prompts and replies are in the transcript copy\n`;
    case "PostToolUse":
    case "after_tool":
      if (e.toolName === "AskUserQuestion" || e.toolName === "request_user_input") {
        return `\n### ${time} — Question asked\n\n${oneLine(e.toolInput, 2000)}\n\n**Answer:** ${oneLine(e.toolResponse, 2000)}\n`;
      }
      return e.error ? `- ${time} **tool error** — ${e.toolName}: ${summarizeToolInput(e.toolInput)} → ${oneLine(e.error)}\n` : null;
    case "PermissionRequest":
      return `- ${time} **permission asked** — ${e.toolName}: ${summarizeToolInput(e.toolInput)}\n`;
    case "PermissionDenied":
      return `- ${time} **permission denied** — ${e.toolName}: ${summarizeToolInput(e.toolInput)}\n`;
    case "PostToolUseFailure":
      return `- ${time} **tool failed or denied** — ${e.toolName}: ${summarizeToolInput(e.toolInput)} → ${oneLine(e.error ?? e.toolResponse ?? "")}\n`;
    case "Notification":
      return `- ${time} notification (${e.notificationType ?? "?"}): ${oneLine(e.notification ?? "")}\n`;
    case "SessionStart":
      return `\n# Session ${e.session} (${tool}) — started ${date} ${time} (${e.source ?? "startup"})\n`;
    case "SessionEnd":
      return `\n_Session ended ${time} (${e.reason ?? "?"})_\n`;
    default:
      return null;
  }
};

// Tools without a session-end event get their transcript copied at the end of each turn.
const copiesTranscript = new Set(["SessionEnd", "Stop", "post_agent_turn"]);

try {
  const raw = JSON.parse(readFileSync(0, "utf8") || "{}");
  const e = normalize(raw);
  const dir = join(process.env.AGENT_LOG_DIR ?? join(homedir(), ".agent-workflow", "logs"), repoName(e.cwd), "sessions");
  mkdirSync(dir, { recursive: true });
  const base = join(dir, `${date}_${tool}_${e.session.slice(0, 8)}`);

  appendFileSync(`${base}.jsonl`, `${JSON.stringify({ logged_at: now.toISOString(), tool, event: e.event, ...raw })}\n`);

  const line = render(e);
  if (line) appendFileSync(`${base}.md`, line);

  if (copiesTranscript.has(e.event) && e.transcript && existsSync(e.transcript)) {
    copyFileSync(e.transcript, `${base}.transcript.jsonl`);
  }
} catch (error) {
  try { process.stderr.write(`session-log: ${error.message}\n`); } catch {}
}
process.exit(0);
