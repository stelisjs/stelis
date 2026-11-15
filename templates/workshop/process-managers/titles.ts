import { defineProcessManager, SendChatMessage } from "stelisjs";
import { titleUpdater } from "../bots/titleUpdater.ts";
import { IssueWritten } from "../events/events.ts";

export const askForTitle = defineProcessManager({
  trigger: [IssueWritten],
  where: ({ payload }) => Boolean(payload.prompt?.trim()),
  handler: async ({ payload }, { sendCommand }) => {
    await sendCommand(
      SendChatMessage.create({
        bot: titleUpdater.id,
        content: `Update the title of issue ${payload.issueNum}.`,
      }),
      { await: false },
    );
  },
});
