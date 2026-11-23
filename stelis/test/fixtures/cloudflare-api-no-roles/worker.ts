import { z } from "zod";
import { local } from "../../../src/core/config/definitions/api.ts";
import { event } from "../../../src/core/eventsourcing/definitions/event.ts";
import { runApi } from "../../../src/platforms/cloudflare/index.ts";
import { machineHandlers } from "../cloudflare-api/machine-handlers.ts";

const Noted = event("Noted", z.object({ text: z.string() }));

export const { Log, worker } = runApi(
  {
    api: local(),
    events: { Noted },
    seedData: [Noted.create({ text: "first" })],
    groups: { laptop: { handlers: machineHandlers } },
  },
  [],
);
export default worker;
