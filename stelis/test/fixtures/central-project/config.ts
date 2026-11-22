import { z } from "zod";
import {
  chatHandlers,
  command,
  defineHandler,
  event,
  executeCliCommandHandler,
  readSessionTitleHandler,
  reopenRunHandler,
  runAgentSessionHandler,
  type StelisConfig,
} from "stelisjs";
import { central } from "stelisjs/central";

const Note = command("Note", z.object({ text: z.string() }));
const Noted = event("Noted", z.object({ text: z.string() }));

export default {
  api: central({
    url: process.env.CENTRAL_URL ?? "http://127.0.0.1:1",
    app: "tiles",
  }),
  events: { Noted },
  commands: { Note },
  groups: {
    myMac: {
      handlers: [
        executeCliCommandHandler,
        reopenRunHandler,
        runAgentSessionHandler,
        readSessionTitleHandler,
        ...chatHandlers,
        defineHandler({
          trigger: Note,
          handler: async (sent, { emit }) => {
            await emit(Noted.create({ text: sent.payload.text }));
          },
        }),
      ],
    },
  },
} satisfies StelisConfig;
