import type { StelisConfig } from "stelisjs";
import * as events from "./events/events.ts";
import * as commands from "./commands/commands.ts";
import {
  commitTask,
  createTask,
  deleteTask,
  endTurn,
  implementTask,
  readRepository,
  reopenImplementation,
} from "./handlers/tasks.ts";
import { commit } from "./workflows/commit.ts";
import { implement, reopen } from "./workflows/implement.ts";
import { defineWorkshop } from "./workshop.ts";

const port = 4234;

export const workshop = defineWorkshop({
  target: process.env["WORKSHOP_TARGET"] ?? "",
  url: `http://localhost:${port}`,
});

export default {
  port,
  db: process.env["WORKSHOP_DATABASE_URL"] ?? "postgres://stelis:stelis@localhost:5433/workshop",
  events,
  commands,
  handlers: [
    createTask,
    implementTask(workshop),
    reopenImplementation,
    commitTask,
    endTurn,
    deleteTask(workshop),
    readRepository(workshop),
  ],
  workflows: [implement(workshop), reopen(workshop), commit(workshop)],
  ui: [{ port: 4236, entrypoint: "./ui/workshop" }],
} satisfies StelisConfig;
