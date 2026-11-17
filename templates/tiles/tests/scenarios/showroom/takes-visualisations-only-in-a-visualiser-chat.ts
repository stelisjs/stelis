import type { Scenario } from "stelisjs/testing";
import { ChatOpened } from "stelisjs/events";
import { RequestVisualisation } from "../../../commands/commands.ts";
import { ASSISTANT } from "../../../events/schema.ts";
import { arabesqueId } from "../../../seedData.ts";

const chatId = crypto.randomUUID();
const asked = {
  enquiryId: crypto.randomUUID(),
  clientId: crypto.randomUUID(),
  chatId,
  tileId: arabesqueId,
  colours: ["004", "017"],
  finish: "sjaj" as const,
  layout: "Ravno",
};

export default {
  description: "takes visualisations only in a visualiser chat",
  given: [ChatOpened.create({ chatId, bot: ASSISTANT })],
  when: [RequestVisualisation.create({ ...asked, message: "Boje: 004" })],
  rejected: "This chat is not with the visualiser.",
} satisfies Scenario;
