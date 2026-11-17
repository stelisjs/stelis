import { ExecuteCliCommand } from "../system/stelis-events.js";
import { defineStepHandler } from "./reaction.js";

/** Runs a command line as a step, any number at once, and answers with its exit code and output. */
export const executeCliCommandHandler = defineStepHandler({
  trigger: ExecuteCliCommand,
  concurrency: { limit: Infinity },
  handler: async ({ payload: { command, cwd, tags } }, { execute }) => ({
    ...(await execute({ command, cwd, tags })),
  }),
});
