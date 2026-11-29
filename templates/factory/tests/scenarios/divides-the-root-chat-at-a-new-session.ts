import { chatProjection } from "stelisjs";
import { ResetChannelSession } from "stelisjs/events";
import type { Scenario } from "stelisjs/testing";
import { channelId, message } from "../sessions.ts";

export default {
  description:
    "shows a divider between the old session's last message and the new session's first",
  when: [
    message("Add a log."),
    ResetChannelSession.create({ channelId }),
    message("Add a test."),
  ],
  expectProjection: [
    chatProjection,
    {
      chats: {
        [channelId]: [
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
