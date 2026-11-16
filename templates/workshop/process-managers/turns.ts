import { defineProcessManager, SessionTurnEnded } from "stelisjs";
import { RecordTurnChanges } from "../commands/commands.ts";

export const recordChangesAtTurnEnd = defineProcessManager({
  trigger: [SessionTurnEnded],
  handler: async ({ payload }, { sendCommand }) => {
    await sendCommand(RecordTurnChanges.create({ runId: payload.runId }), { await: false });
  },
});
