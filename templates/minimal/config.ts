import { shellQuote, type StelisConfig } from "stelisjs";
import * as events from "./events/events.ts";
import * as commands from "./commands/commands.ts";
import * as tasks from "./tasks/tasks.ts";
import { tickOnRequest } from "./handlers/tickOnRequest.ts";
import { noteOnTick } from "./pipelines/noteOnTick.ts";
import { summarizeNotes } from "./workflows/summarizeNotes.ts";

export default {
  port: 1234,
  db: process.env.DATABASE_URL ?? "postgres://stelis:stelis@localhost:5432/stelis",
  events,
  commands,
  tasks,
  handlers: [tickOnRequest],
  pipelines: [noteOnTick],
  workflows: [summarizeNotes],
  crons: {
    tick: { cron: "* * * * *", script: "scripts/tick.ts" },
  },
  sessionConfig: [
    {
      types: ["appendNote"],
      maxConcurrent: 1,
      command: (task) =>
        `stelis claim ${task.taskId} > /dev/null && ` +
        `claude --session-id ${task.taskId} ${shellQuote(task.prompt)} ` +
        `--allowedTools "Read,Edit,Write,Bash(stelis:*)" --permission-mode dontAsk`,
      reopen: (task) => `claude --resume ${task.taskId}`,
    },
  ],
  ui: [
    { port: 1235, entrypoint: "stelisjs/dashboard" },
    { port: 1236, entrypoint: "./ui/notes" },
  ],
} satisfies StelisConfig;
