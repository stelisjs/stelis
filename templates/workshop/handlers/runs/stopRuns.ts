import { defineHandler, RunAlreadyTerminal } from "stelisjs";
import { StopRuns } from "../../commands/commands.ts";

export default defineHandler({
  trigger: StopRuns,
  handler: async ({ payload }, { runs }) => {
    for (const runId of payload.runIds) {
      try {
        await runs.fail(runId, { reason: "Stopped.", stopped: true });
      } catch (err) {
        if (!(err instanceof RunAlreadyTerminal)) {
          throw err;
        }
      }
    }
  },
});
