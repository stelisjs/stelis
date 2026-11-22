import { local, cron, defineProcessManager, type StelisConfig } from "stelisjs";
export default {
  api: local({ db: "postgres://stelis:stelis@localhost:5432/stelis" }),
  events: {},
  processManagers: {
    tick: defineProcessManager({
      trigger: cron("0 0 30 2 *"),
      async handler() {},
    }),
  },
} satisfies StelisConfig;
