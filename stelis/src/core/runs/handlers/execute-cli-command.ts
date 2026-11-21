import { ExecuteCliCommand } from "../../system/commands/stelis-commands.js";
import { defineRunHandler } from "../definitions/reaction.js";

/** Runs a command line as a step, any number at once, and answers with its exit code and output. */
export const executeCliCommandHandler = defineRunHandler({
  trigger: ExecuteCliCommand,
  concurrency: { limit: Infinity },
  handler: async ({ payload: { command, cwd } }, { execute }) => ({
    ...(await execute({ command, cwd })),
  }),
});
