import { projection } from "../../eventsourcing/definitions/projection.js";
import { BotCreated, BotUpdated } from "../../system/events/stelis-events.js";

export const botNames = projection([BotCreated, BotUpdated], {
  initial: () => ({}) as Record<string, string>,
  reduce: (bots, entry) => {
    if (BotCreated.is(entry) || BotUpdated.is(entry)) {
      bots[entry.payload.id] = entry.payload.name;
    }
    return bots;
  },
});
