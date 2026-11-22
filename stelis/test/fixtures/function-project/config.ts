import { z } from "zod";
import {
  command,
  defineHandler,
  defineProcessManager,
  event,
  executeCliCommandHandler,
  type StelisConfig,
} from "stelisjs";
import { central } from "stelisjs/central";

const RequestSample = command("RequestSample", z.object({ tile: z.string() }));
const SampleRequested = event(
  "SampleRequested",
  z.object({ tile: z.string() }),
);

export default {
  api: central({
    url: process.env.CENTRAL_URL ?? "http://127.0.0.1:1",
    app: "tiles",
    origins: ["https://tiles.example.com"],
  }),
  events: { SampleRequested },
  commands: { RequestSample },
  groups: {
    functions: {
      handlers: [
        defineHandler({
          trigger: RequestSample,
          handler: async (sent, { emit }) => {
            await emit(SampleRequested.create({ tile: sent.payload.tile }));
          },
        }),
      ],
      processManagers: {
        settle: defineProcessManager({
          trigger: SampleRequested,
          ...(process.env.DEBOUNCE === undefined ? {} : { debounce: 100 }),
          handler: async () => {},
        }),
      },
    },
    laptop: { handlers: [executeCliCommandHandler] },
  },
} satisfies StelisConfig;
