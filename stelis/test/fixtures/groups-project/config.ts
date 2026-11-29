import {
  local,
  command,
  defineBot,
  defineHandler,
  defineProcessManager,
  event,
  channelHandlers,
  executeCliCommandHandler,
  readSessionTitleHandler,
  reopenRunHandler,
  runAgentSessionHandler,
  Started,
  type StelisConfig,
} from "stelisjs";
import { z } from "zod";

const StageEnded = event("StageEnded", z.object({}));
const StartStage = command("StartStage", z.object({}));

export default {
  api: local({
    db: process.env.STELIS_DB,
    port: Number(process.env.STELIS_PORT ?? 0),
  }),
  events: { StageEnded },
  commands: { StartStage },
  bots: [
    defineBot({
      id: "echo",
      name: "echo",
      newSession: ({ channelId }) => `stelis say --channel ${channelId} pong`,
    }),
  ],
  groups: {
    local: {
      handlers: [
        defineHandler({ trigger: StartStage, handler: async () => {} }),
      ],
      processManagers: {
        startNextStage: defineProcessManager({
          trigger: StageEnded,
          async handler(_, { sendCommand }) {
            await sendCommand(StartStage.create({}));
          },
        }),
      },
    },
    myMac: {
      handlers: [
        executeCliCommandHandler,
        reopenRunHandler,
        runAgentSessionHandler,
        readSessionTitleHandler,
        ...channelHandlers,
      ],
      processManagers: {
        listenForMessages: defineProcessManager({
          trigger: Started,
          async handler() {
            console.log("listening for messages");
          },
        }),
      },
    },
  },
} satisfies StelisConfig;
