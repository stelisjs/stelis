import type { Scenario } from "stelisjs/testing";
import { chatOpened, chatSessions, message } from "../sessions.ts";

export default {
  description:
    "answers two messages in a row in the root chat from the session of the first",
  given: [chatOpened],
  when: [message("Add a log."), message("Make it two logs.")],
  expectProjection: [chatSessions, { root: [0, 0] }],
} satisfies Scenario;
