import type { Scenario } from "stelisjs/testing";
import { ChannelOpened } from "stelisjs/events";
import { RequestVisualisation } from "../../../commands/commands.ts";
import { ASSISTANT } from "../../../events/schema.ts";
import { arabesqueId } from "../../../seedData.ts";

const channelId = crypto.randomUUID();
const asked = {
  enquiryId: crypto.randomUUID(),
  clientId: crypto.randomUUID(),
  channelId,
  tileId: arabesqueId,
  colours: ["004", "017"],
  finish: "sjaj" as const,
  layout: "Ravno",
};

export default {
  description: "takes visualisations only in a visualiser chat",
  given: [
    ChannelOpened.create({
      channelId,
      name: "Chat",
      bots: [{ bot: ASSISTANT, notify: "all" }],
    }),
  ],
  when: [RequestVisualisation.create({ ...asked, message: "Boje: 004" })],
  rejected: "This chat is not with the visualiser.",
} satisfies Scenario;
