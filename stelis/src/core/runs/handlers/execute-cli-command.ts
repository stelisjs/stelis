import { ExecuteCliCommand } from "../../system/commands/stelis-commands.js";
import { defineRunHandler } from "../definitions/reaction.js";

/** Runs a command line as a step, any number at once, and answers with its exit code and output; with `throws`, an exit code other than 0 fails the command. */
export const executeCliCommandHandler = defineRunHandler({
  trigger: ExecuteCliCommand,
  concurrency: { limit: Infinity },
  handler: async ({ payload: { command, cwd, tags, throws } }, { execute }) => {
    const exit = await execute({ command, cwd, tags });
    if (throws && exit.exitCode !== 0) {
      throw new Error(
        exit.output.trim() || `${command} exited with code ${exit.exitCode}.`,
      );
    }
    return { ...exit };
  },
});
