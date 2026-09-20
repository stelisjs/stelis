import { cron, defineWorkflow, type StelisConfig } from "stelisjs";
export default {
  db: "postgres://stelis:stelis@localhost:5432/stelis",
  events: {},
  workflows: [
    defineWorkflow({ name: "tick", trigger: cron("every 5 minutes"), async handler() {} }),
  ],
} satisfies StelisConfig;
