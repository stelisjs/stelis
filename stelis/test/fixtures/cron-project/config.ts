import { z } from "zod";
import {
  local,
  command,
  cron,
  defineHandler,
  defineProcessManager,
  ExecuteCliCommand,
  type StelisConfig,
} from "stelisjs";

const RefreshFeed = command("RefreshFeed", z.object({}));
const WriteReport = command("WriteReport", z.object({}));

export default {
  api: local({ db: "postgres://stelis:stelis@localhost:5432/stelis" }),
  events: {},
  commands: { RefreshFeed, WriteReport },
  handlers: [
    defineHandler({
      trigger: RefreshFeed,
      async handler(_, { sendCommand }) {
        await sendCommand(
          ExecuteCliCommand.create({ command: "node scripts/refresh-feed.ts" }),
        );
      },
    }),
    defineHandler({
      trigger: WriteReport,
      async handler(_, { sendCommand }) {
        await sendCommand(
          ExecuteCliCommand.create({
            command: "node scripts/report.ts",
            cwd: "../reports",
          }),
        );
      },
    }),
  ],
  processManagers: {
    refreshFeed: defineProcessManager({
      trigger: cron("*/5 * * * *"),
      async handler(_, { sendCommand }) {
        await sendCommand(RefreshFeed.create({}));
      },
    }),
    nightlyReport: defineProcessManager({
      trigger: cron("30 2 * * *"),
      async handler(_, { sendCommand }) {
        await sendCommand(WriteReport.create({}));
      },
    }),
  },
} satisfies StelisConfig;
