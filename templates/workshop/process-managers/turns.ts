import { defineProcessManager, SessionTurnEnded } from "stelisjs";
import { RecordTurnChanges } from "../commands/commands.ts";

export const recordChangesAtTurnEnd = defineProcessManager({
  trigger: [SessionTurnEnded],
  handler: async ({ payload }) => {
    await RecordTurnChanges.send({ runId: payload.runId }, { await: false });
  },
});
