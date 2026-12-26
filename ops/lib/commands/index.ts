// Every nbs command, in the order of the usage text. The order of the checks follows it too: a command line with two
// faults is refused for the one of the module that comes first in a stage.
import { correct } from "./correct.ts";
import { director } from "./director.ts";
import { factory } from "./factory.ts";
import { pr } from "./pr.ts";
import { project } from "./project.ts";
import { report } from "./report.ts";
import { review } from "./review.ts";
import { start } from "./start.ts";
import { stop } from "./stop.ts";
import type { CommandModule } from "./types.ts";
import { ui } from "./ui.ts";

export const COMMAND_MODULES: CommandModule[] = [factory, project, start, stop, director, ui, pr, correct, review, report];
