import { defineProcessManager, Started } from "stelisjs";
import { FetchMissedMessages } from "../commands.js";

export function createMissedMessagesFetcher() {
  return defineProcessManager({
    trigger: Started,
    async handler(started, { sendCommand }) {
      await sendCommand(
        FetchMissedMessages.create({ since: started.position }),
      );
    },
  });
}
