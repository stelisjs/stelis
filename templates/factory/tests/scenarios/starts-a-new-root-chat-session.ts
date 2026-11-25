import { ResetChatSession } from "stelisjs/events";
import type { Scenario } from "stelisjs/testing";
import { chatId, chatOpened, chatSessions, message } from "../sessions.ts";

export default {
  description:
    "starts a new root chat session after New session and continues it",
  given: [chatOpened],
  when: [
    message("Add a log."),
    ResetChatSession.create({ chatId }),
    message("Add a test."),
    message("Make it two tests."),
  ],
  expectProjection: [chatSessions, { root: [0, 1, 1] }],
} satisfies Scenario;
