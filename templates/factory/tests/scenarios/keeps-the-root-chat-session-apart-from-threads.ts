import type { Scenario } from "stelisjs/testing";
import { threadOf, writtenWithThread } from "../given.ts";
import { chatSessions, message } from "../sessions.ts";

const { threadId } = threadOf(1);

export default {
  description:
    "answers an issue thread in its own session, leaving the root chat's session as it was",
  given: writtenWithThread(1),
  when: [
    message("Add a log."),
    message("Rename it.", threadId),
    message("Make it two logs."),
  ],
  expectProjection: [chatSessions, { root: [0, 0], threads: [1] }],
} satisfies Scenario;
