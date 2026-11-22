import { defineProcessManager, SendChatMessage } from "stelisjs";
import { MessageReceived, MissedMessagesReceived } from "../events.js";
import { savedRouting } from "../options.js";

export function createMessageForwarder() {
  return defineProcessManager({
    trigger: [MessageReceived, MissedMessagesReceived],
    where: (event) => !MessageReceived.is(event) || !event.payload.authorIsBot,
    async handler({ payload }, context) {
      const { channelId, bot } = await context.getState(savedRouting);
      if (!bot || payload.channelId !== channelId) {
        return;
      }
      const outcome = await context.sendCommand(
        SendChatMessage.create({
          bot,
          content: payload.content,
          ...(payload.attachments ? { attachments: payload.attachments } : {}),
        }),
      );
      if (outcome.status !== "done") {
        context.log(
          `Message for ${bot} ${outcome.status}: ${outcome.reason ?? "no reason given"}`,
        );
      }
    },
  });
}
