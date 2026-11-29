import { ResetChannelSession } from "stelisjs/events";
import type { Scenario } from "stelisjs/testing";
import { channelId, chatSessions, message } from "../sessions.ts";

export default {
  description:
    "starts a new root chat session after New session and continues it",
  when: [
    message("Add a log."),
    ResetChannelSession.create({ channelId }),
    message("Add a test."),
    message("Make it two tests."),
  ],
  expectProjection: [chatSessions, { root: [0, 1, 1] }],
} satisfies Scenario;
