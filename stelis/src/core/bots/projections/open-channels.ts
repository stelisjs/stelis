import { projection } from "../../eventsourcing/definitions/projection.js";
import { ChannelOpened } from "../../system/events/stelis-events.js";

export const openChannels = projection([ChannelOpened], {
  initial: () => ({}) as Record<string, true>,
  reduce: (channels, entry) => {
    if (ChannelOpened.is(entry)) {
      channels[entry.payload.channelId] = true;
    }
    return channels;
  },
});
