// What each module of ops/lib/commands/ declares for one nbs command: its usage lines, the shape of its command line
// (its spec), the options it owns, and its checks of a parsed command line. nbs-plan.mjs composes them.
// And the run a module may export, which nbs.mjs starts (command-run.ts).

/** What a command line holds that a command may refuse. */
export type CheckContext = {
  command: string;
  action: string | undefined;
  /** the command and its action, as the refusals name them: "review push" */
  named: string;
  values: Record<string, string | boolean | undefined>;
  target: string | undefined;
  branch: string | undefined;
  folder: string | undefined;
  /** as typed */
  builders: string | undefined;
  taskId: string | undefined;
  /** the arguments left after the ones the command takes */
  extra: string[];
  syncing: boolean;
};

/** The words of a refusal, or null when the command line passes. */
export type Check = (context: CheckContext) => string | null;

/** What a command takes: its action words, its arguments, and the options only it knows. */
export type CommandSpec = {
  actions?: string[];
  /** the command also runs without an action; a word that is none is then an unexpected argument */
  actionOptional?: boolean;
  target?: string;
  /** the only action that takes the target; absent, every one does */
  targetAction?: string;
  branch?: string;
  /** the only action that takes the branch; absent, every one does */
  branchAction?: string;
  /** the only action that takes a folder, after the project */
  folderAction?: string;
  /** the only action that takes a number of builders, after the project */
  buildersAction?: string;
  taskId?: string;
  branches?: boolean;
  sync?: boolean;
  port?: boolean;
  schedule?: string;
  onlyNew?: string;
  noCopy?: string;
  anyTarget?: string;
};

export type OptionDefinition = { type: "string" | "boolean"; short?: string };

/**
 * The stages of the checks, in the order they run; within a stage, in the order of COMMAND_MODULES. Every check runs
 * for every command line, so each one tests `command` itself.
 * options: an option given to a command that is not its owner; arguments: what follows the project;
 * afterArguments and last: the options that depend on the arguments being right.
 */
export type CommandChecks = {
  options?: Check[];
  arguments?: Check[];
  afterArguments?: Check[];
  last?: Check[];
};

export type CommandModule = {
  name: string;
  /** its lines of the usage text, in the order they are printed */
  usage: string[];
  spec: CommandSpec;
  /** the options this command owns, as util.parseArgs takes them; one that two commands take is declared the same in both */
  options?: Record<string, OptionDefinition>;
  checks?: CommandChecks;
};

/** What a command's run receives from nbs.mjs, once the command line and the config are read. */
export type CommandContext = {
  /** the parsed config of the host; a command that reads more of it types what it reads */
  config: { hostName: string; projects: Array<{ name: string }>; [key: string]: unknown };
  /** the parsed command line, with the command's own fields as parseCommandLine names them */
  commandLine: { command: string; action?: string; target?: string; [field: string]: unknown };
  /** one line for the user, on standard output */
  say: (line: string) => void;
  /** one line for the user, on standard error */
  complain: (line: string) => void;
  hostName: string;
  dryRun: boolean;
};

/**
 * A module of ops/lib/commands/ that exports `run` of this type is started by nbs.mjs without a line there. It returns
 * the exit status. The pure nbs-plan.mjs loads every module for its declaration, so a run imports its I/O (and
 * nbs-plan.mjs itself, which would be a cycle) inside its body, never at the top of the module.
 */
export type CommandRun = (context: CommandContext) => number | Promise<number>;
