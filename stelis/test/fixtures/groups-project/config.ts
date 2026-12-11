import {
  local,
  BotCreated,
  command,
  defineHandler,
  defineProcessManager,
  channelHandlers,
  executeCliCommandHandler,
  readSessionTitleHandler,
  reopenRunHandler,
  runAgentSessionHandler,
  Started,
  type StelisConfig,
} from "stelisjs";
import { z } from "zod";

const StartStage = command("StartStage", z.object({}));

export default {
  api: local({
    db: process.env.STELIS_DB,
    port: Number(process.env.STELIS_PORT ?? 0),
  }),
  events: {},
  commands: { StartStage },
  botTemplates: [
    {
      name: "echo",
      configurable: {},
      newSession: ({ channelId }) => `stelis say --channel ${channelId} pong`,
    },
  ],
  seedData: [
    BotCreated.create({
      id: "echo",
      name: "echo",
      template: "echo",
      config: {},
    }),
  ],
  groups: {
    local: {
      handlers: [
        defineHandler({ trigger: StartStage, handler: async () => {} }),
      ],
      processManagers: {
        watchStages: defineProcessManager({
          trigger: Started,
          async handler() {
            console.log("watching stages");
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
