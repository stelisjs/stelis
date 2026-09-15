import type { StelisConfig } from "stelisjs";
import * as events from "./events/events.ts";
import * as commands from "./commands/commands.ts";
import { tickOnRequest } from "./handlers/tickOnRequest.ts";
import { noteOnTick } from "./workflows/noteOnTick.ts";
import { summarizeNotes } from "./workflows/summarizeNotes.ts";
import { notes } from "./bots/notes.ts";

export default {
  port: 1234,
  db: process.env.DATABASE_URL ?? "postgres://stelis:stelis@localhost:5432/stelis",
  events,
  commands,
  handlers: [tickOnRequest],
  workflows: [noteOnTick, summarizeNotes],
  bots: [notes],
  mcp: { tools: [summarizeNotes] },
  crons: {
    tick: { cron: "* * * * *", script: "scripts/tick.ts" },
  },
  ui: [
    { port: 1235, entrypoint: "stelisjs/dashboard" },
    { port: 1236, entrypoint: "./ui/notes" },
  ],
} satisfies StelisConfig;
