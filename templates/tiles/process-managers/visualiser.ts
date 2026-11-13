import { defineProcessManager } from "stelisjs";
import { RunFailed, RunSucceeded } from "stelisjs/events";
import { EndVisualiserSession } from "../commands/commands.ts";
import { abandonedBy } from "../handlers/visualiser.ts";

export const visualiserSessionEnded = defineProcessManager({
  trigger: [RunSucceeded, RunFailed],
  handler: async ({ payload }, { getState, sendCommand }) => {
    if (await abandonedBy(getState, payload.runId)) {
      await sendCommand(EndVisualiserSession.create({ runId: payload.runId }), { await: false });
    }
  },
});
