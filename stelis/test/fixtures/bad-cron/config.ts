import { cron, defineProcessManager, type StelisConfig } from "stelisjs";
export default {
  db: "postgres://stelis:stelis@localhost:5432/stelis",
  events: {},
  processManagers: {
    tick: defineProcessManager({ trigger: cron("every 5 minutes"), async handler() {} }),
  },
} satisfies StelisConfig;
