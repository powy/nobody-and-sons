// The general review by another model (spec docs/specs/CUT-cut-and-review-once.md, CUT-R6): optional, and never
// blocking. What a session is told of it, and whether it ran it or said why not. Pure.
import { ownToolCalls } from "./review-ran.mjs";

// Above the 25 minutes the kit's script gives the other model, and above the 10 a background command gets by default.
const TIME_LIMIT_MS = 30 * 60_000;

/** CUT-R6, CUT-D22: what a session's prompt says of the general review, `base` being its branch's; "" without a command. */
export const generalReviewText = (command, base) =>
  command === null
    ? ""
    : [
        `This project has a general review by another model. Run its command once, on your final code, with the other reviews: \`${command.trim()} origin/${base}\`.`,
        `Run it as written, in the background, with your tool's time limit set to ${TIME_LIMIT_MS} ms (its default would cut the review short), and wait for its end.`,
        "Give its findings to the arbiter with the others, and copy its last line into your review document's Verification.",
        "It never blocks: when it fails, is missing or doesn't answer in time, go on without it (no second try, no other model) and write `General review: not run (<reason>)` there, on a line of its own.",
        "The loop looks for a run in this attempt's own log, or for that line.",
      ].join(" ");

// How a run is found: each shell text the session ran is read once, without its here-documents, for the places where a
// command starts (commandStarts); at each, what may stand before a command is passed (PREFIX) until the setting's own
// text is there (runsAt). So a command quoted in a message, a comment or a file is no run. Not a whole shell: a command
// in `bash -c "…"`, in a here-document given to a shell, after another in "$(a && b)", in backticks, or with quotes
// the setting doesn't have is missed. A miss never blocks: it costs one refusal, not counted; missed again, the review
// copy says `not attempted` though it ran. So the prompt says to run the command as written.

/** A home folder as a command may write it: the setting's `~` is often written out by the session, or the reverse. */
const HOME = /(?:\$HOME|\$\{HOME\}|\/home\/[^/\s"']+|\/root)(?=\/)/g;
/** A here-document: its operator, the rest of its first line, and its body, which is text and not commands. */
const HEREDOC = /(?<!<)<<-?[ \t]*(["']?)(\w+)\1([^\n]*)\n(?:[\s\S]*?\n)?[ \t]*\2(?=\n|$)/g;
/** What may stand before a command and still run it: spaces, a line's continuation, a variable, a word, a time limit. */
const PREFIX = /\s+|\\\r?\n|[A-Za-z_]\w*=(?:"[^"]*"|'[^']*'|[^\s"']*)\s|(?:nohup|exec|time|env|command|if|then|elif|else|while|until|do|!|\{)\s|timeout\s+(?:-[ks]\s+\S+\s+|-(?![ks]\s)\S+\s+)*[\d.]+[smhd]?\s/y;

/** The positions of a shell text where a command starts: outside quotes and comments, or in a "$(…)". */
const commandStarts = (text) => {
  const starts = [0];
  let quote = null;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (char === "\\" && quote !== "'") i += 1;
    else if (char === "(" && quote === '"' && text[i - 1] === "$") starts.push(i + 1);
    else if (quote !== null) quote = char === quote ? null : quote;
    else if (char === '"' || char === "'") quote = char;
    else if (char === "#" && (i === 0 || /\s/.test(text[i - 1]))) {
      // On to the comment's last character: its newline starts a command.
      const end = text.indexOf("\n", i);
      i = (end === -1 ? text.length : end) - 1;
    } else if (";&|(\n".includes(char)) starts.push(i + 1);
  }
  return starts;
};

/** Whether `command` is what runs at `start`, once what may stand before it is passed. */
const runsAt = (text, command, start) => {
  if (text.startsWith(command, start)) return /^(?:$|[\s;&|<>()"'])/.test(text.slice(start + command.length, start + command.length + 1));
  PREFIX.lastIndex = start;
  const prefix = PREFIX.exec(text);
  return prefix !== null && runsAt(text, command, start + prefix[0].length);
};

const plain = (text) => text.replace(HOME, "~");

/**
 * CUT-R6: whether the session itself called the general review's command, from its log. It counts from its start,
 * however it ended: a command that fails or is missing never blocks. One only quoted, read or written in a file is none.
 */
export const ranGeneralReview = (logText, command) => {
  const wanted = plain(command.trim());
  return ownToolCalls(logText)
    .filter((call) => call.name === "Bash" && typeof call.input?.command === "string")
    .map((call) => plain(call.input.command.replace(HEREDOC, "$3")))
    .some((text) => commandStarts(text).some((start) => runsAt(text, wanted, start)));
};

/**
 * CUT-R6: whether a review document holds the line that says why the general review was not run, in backticks or bold
 * or not; its reason left to fill (`<reason>`) is none.
 */
export const saysNotRun = (documentText) => /^[ \t]*(?:[-*][ \t]+)?[`*]*General review\**:\**[ \t]+not run \((?!<reason>\))[^\S\n]*[^)\s][^)\n]*\)/m.test(documentText);

/**
 * CUT-R6: whether the general review is set, and a session neither ran it nor said why not. `documentText`: "" without
 * a document, null when it couldn't be read, which says nothing of what the session wrote.
 */
export const isGeneralReviewMissing = ({ command, logText, documentText }) => command !== null && documentText !== null && !saysNotRun(documentText) && !ranGeneralReview(logText, command);

/** CUT-R6: the refusal's reason, which the retry's prompt repeats; isRefusedForGeneralReview knows the refusal by it. */
export const NEITHER_RUN_NOR_SAID = "the general review was neither run nor said not run: run its command, or write the line `General review: not run (<reason>)` in the review document, then answer done";

/**
 * CUT-R6, CUT-Q13: whether the last attempt's task, or its correction, was already refused for its general review, alone
 * or with something else missing: it is refused once.
 */
export const isRefusedForGeneralReview = (attempts) =>
  attempts.some((attempt) => attempt.correction === attempts.at(-1).correction && ["incomplete", "failed"].includes(attempt.result) && attempt.reason?.includes(NEITHER_RUN_NOR_SAID));

/** CUT-R6: what the task records of a delivery accepted with neither a run nor the line. */
const NOT_ATTEMPTED = "not attempted";

/**
 * CUT-R6, CUT-Q13: the end of a done attempt once its general review is looked at: { refusal } (null: none) and
 * `generalReview`, what its delivery then records. `failure`: the refusal it already has (a review document or an agent
 * missing), or null. A general review missing is refused once: named with that failure or, alone, by an attempt
 * `incomplete`, which isn't counted. After that it is recorded and refuses nothing.
 */
export const generalReviewVerdict = ({ command, logText, documentText, attempts, failure }) => {
  if (!isGeneralReviewMissing({ command, logText, documentText })) return { refusal: failure };
  if (isRefusedForGeneralReview(attempts)) return { refusal: failure, generalReview: NOT_ATTEMPTED };
  if (failure === null) return { refusal: { result: "incomplete", reason: NEITHER_RUN_NOR_SAID } };
  return { refusal: { ...failure, reason: `${failure.reason}; ${NEITHER_RUN_NOR_SAID}` } };
};

/** CUT-R6: the review copy's line, from what the task records ("" when nothing). */
export const generalReviewLine = (reason) => (reason === undefined ? "" : `General review: not run (${reason})`);
