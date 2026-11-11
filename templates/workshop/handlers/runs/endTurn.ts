import { defineHandler } from "stelisjs";
import { EndTurn } from "../../commands/commands.ts";
import { TurnEnded } from "../../events/events.ts";

export default defineHandler({
  trigger: EndTurn,
  handler: async ({ payload }, { emit }) => {
    await emit(
      TurnEnded.create({ sessionId: payload.session_id, message: payload.last_assistant_message }),
    );
  },
});
