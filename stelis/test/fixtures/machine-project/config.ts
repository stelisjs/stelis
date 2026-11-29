import { z } from "zod";
import {
  channelHandlers,
  command,
  defineHandler,
  event,
  executeCliCommandHandler,
  local,
  readSessionTitleHandler,
  reopenRunHandler,
  runAgentSessionHandler,
  type StelisConfig,
} from "stelisjs";

const Note = command("Note", z.object({ text: z.string() }));
const Noted = event("Noted", z.object({ text: z.string() }));

export default {
  api: local({ db: "postgres://nobody@127.0.0.1:1/nothing" }),
  events: { Noted },
  commands: { Note },
  groups: {
    myMac: {
      handlers: [
        executeCliCommandHandler,
        reopenRunHandler,
        runAgentSessionHandler,
        readSessionTitleHandler,
        ...channelHandlers,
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
