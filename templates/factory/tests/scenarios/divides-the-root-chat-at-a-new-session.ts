import { chatProjection } from "stelisjs";
import { ResetChatSession } from "stelisjs/events";
import type { Scenario } from "stelisjs/testing";
import { chatId, chatOpened, message } from "../sessions.ts";

export default {
  description:
    "shows a divider between the old session's last message and the new session's first",
  given: [chatOpened],
  when: [
    message("Add a log."),
    ResetChatSession.create({ chatId }),
    message("Add a test."),
  ],
  expectProjection: [
    chatProjection,
    {
      chats: {
        [chatId]: [
          { from: "user", text: "Add a log." },
          { from: "bot", text: "Done." },
          { from: "system", notice: "new-session" },
          { from: "user", text: "Add a test." },
          { from: "bot", text: "Done." },
        ],
      },
    },
  ],
} satisfies Scenario;
