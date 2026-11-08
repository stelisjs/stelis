import { cron, defineWorkflow, type StelisConfig } from "stelisjs";
export default {
  db: "postgres://stelis:stelis@localhost:5432/stelis",
  events: {},
  workflows: { tick: defineWorkflow({ trigger: cron("0 0 30 2 *"), async handler() {} }) },
} satisfies StelisConfig;
