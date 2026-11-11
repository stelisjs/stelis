import { z } from "zod";
import { command, cron, defineHandler, defineProcessManager, type StelisConfig } from "stelisjs";

const RefreshFeed = command("RefreshFeed", z.object({}));
const WriteReport = command("WriteReport", z.object({}));

export default {
  db: "postgres://stelis:stelis@localhost:5432/stelis",
  events: {},
  commands: { RefreshFeed, WriteReport },
  handlers: [
    defineHandler({
      trigger: RefreshFeed,
      async handler(_, { execute }) {
        await execute({ command: "node scripts/refresh-feed.ts" });
      },
    }),
    defineHandler({
      trigger: WriteReport,
      async handler(_, { execute }) {
        await execute({ command: "node scripts/report.ts", cwd: "../reports" });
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
