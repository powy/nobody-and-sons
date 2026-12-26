// The edge that starts an nbs command from its own module (ops/lib/commands/<name>.ts), so that a new command needs no
// line in nbs.mjs.
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { CommandRun } from "./commands/types.ts";

const COMMANDS_FOLDER = fileURLToPath(new URL("./commands", import.meta.url));
const COMMAND_NAME = /^[a-z][a-z-]*$/;

/**
 * The `run` exported by the command's module, or null when it exports none or there is no such module. Only a file
 * the folder lists is imported, under a name that can't be a path. A module that fails to load throws its own error.
 * `folder` is for the tests.
 */
export const findCommandRun = async (name: string, folder: string = COMMANDS_FOLDER): Promise<CommandRun | null> => {
  if (!COMMAND_NAME.test(name)) return null;
  const file = `${name}.ts`;
  if (!readdirSync(folder).includes(file)) return null;
  const commandModule: { run?: CommandRun } = await import(pathToFileURL(join(folder, file)).href);
  return commandModule.run ?? null;
};
