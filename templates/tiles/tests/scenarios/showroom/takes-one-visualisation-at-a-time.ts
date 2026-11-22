import type { Scenario } from "stelisjs/testing";
import { ChatOpened } from "stelisjs/events";
import { RequestVisualisation } from "../../../commands/commands.ts";
import { VisualisationRequested } from "../../../events/events.ts";
import { VISUALISER } from "../../../events/schema.ts";
import { arabesqueId } from "../../../seedData.ts";
import { at } from "../../history.ts";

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
  description: "takes one visualisation at a time in a chat",
  given: [
    ChatOpened.create({ chatId, bot: VISUALISER }),
    VisualisationRequested.create({
      visualisationId: crypto.randomUUID(),
      ...asked,
      at,
    }),
  ],
  when: [RequestVisualisation.create({ ...asked, message: "Boje: 004" })],
  rejected: "The previous picture is still being made.",
} satisfies Scenario;
