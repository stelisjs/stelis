import { defineProcessManager, SendChannelMessage } from "stelisjs";
import { MessageReceived, MissedMessagesReceived } from "../events.js";
import { savedRouting } from "../options.js";
import { postedMessages } from "../posted.js";

export function createMessageForwarder() {
  return defineProcessManager({
    trigger: [MessageReceived, MissedMessagesReceived],
    where: (event) => !MessageReceived.is(event) || !event.payload.authorIsBot,
    async handler(event, context) {
      const { payload } = event;
      const { channelId, bot } = await context.getState(savedRouting);
      const { threadOf } = await context.getState(postedMessages);
      const thread =
        MessageReceived.is(event) && event.payload.replyTo
          ? threadOf.get(event.payload.replyTo)
          : undefined;
      const target =
        thread ??
        (bot && payload.channelId === channelId ? { bot } : undefined);
      if (target === undefined) {
        return;
      }
      const outcome = await context.sendCommand(
        SendChannelMessage.create({
          ...target,
          content: payload.content,
          ...(payload.attachments ? { attachments: payload.attachments } : {}),
        }),
      );
      if (outcome.status !== "done") {
        context.log(
          `Message for ${target.bot} ${outcome.status}: ${outcome.reason ?? "no reason given"}`,
        );
      }
    },
  });
}
