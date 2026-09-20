import { defineHandler } from "stelisjs";
import { ImportMessage } from "../commands.js";
import { MessageReceived } from "../events.js";

export const importMessage = defineHandler({
  trigger: ImportMessage,
  async handler({ payload }, { fold, emit, signal }) {
    const seen = await fold(
      (found, event) =>
        found || (MessageReceived.is(event) && event.payload.messageId === payload.messageId),
      false,
      { types: [MessageReceived] },
    );
    signal.throwIfAborted();
    if (seen) return { received: false };
    await emit(MessageReceived.create(payload));
    return { received: true };
  },
});
