import { projection } from "../../eventsourcing/definitions/projection.js";
import { ChatOpened } from "../../system/events/stelis-events.js";

export const chatBots = projection([ChatOpened], {
  initial: () => ({}) as Record<string, string>,
  reduce: (bots, entry) => {
    if (ChatOpened.is(entry)) {
      bots[entry.payload.chatId] = entry.payload.bot;
    }
    return bots;
  },
});
