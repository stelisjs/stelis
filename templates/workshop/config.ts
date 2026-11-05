import type { StelisConfig } from "stelisjs";
import * as events from "./events/events.ts";
import * as commands from "./commands/commands.ts";
import { createTask, implementTask, readRepository } from "./handlers/tasks.ts";
import { implement } from "./workflows/implement.ts";
import { defineWorkshop } from "./workshop.ts";

export const workshop = defineWorkshop({ target: process.env["WORKSHOP_TARGET"] ?? "" });

export default {
  port: 4234,
  db: process.env["WORKSHOP_DATABASE_URL"] ?? "postgres://stelis:stelis@localhost:5433/workshop",
  events,
  commands,
  handlers: [createTask, implementTask(workshop), readRepository(workshop)],
  workflows: [implement(workshop)],
  ui: [{ port: 4236, entrypoint: "./ui/workshop" }],
} satisfies StelisConfig;
