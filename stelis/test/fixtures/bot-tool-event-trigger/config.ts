import { z } from "zod";
import { defineBot, defineWorkflow, event, type StelisConfig } from "stelisjs";

const Ticked = event("Ticked", z.object({}));
const onTick = defineWorkflow({ name: "onTick", trigger: Ticked, async handler() {} });

export default {
  db: "postgres://stelis:stelis@localhost:5432/stelis",
  events: { Ticked },
  workflows: [onTick],
  bots: [defineBot({ id: "helper", name: "helper", newSession: "true", mcpTools: [onTick] })],
} satisfies StelisConfig;
