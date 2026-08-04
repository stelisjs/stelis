// What this project declares to orchid — see the README for the tour.
import { shellQuote, type OrchidConfig } from "event-orchid";
import * as events from "./events/events.ts";
import * as tasks from "./tasks/tasks.ts";
import { noteOnTick } from "./pipelines/noteOnTick.ts";

export default {
  port: 1234,
  db: process.env.DATABASE_URL ?? "postgres://orchid:orchid@localhost:5432/orchid",
  events,
  tasks,
  pipelines: [noteOnTick],
  crons: {
    tick: { cron: "* * * * *", script: "scripts/tick.ts" },
  },
  sessionConfig: [
    {
      types: ["appendNote"],
      maxConcurrent: 1,
      command: (task) =>
        `orchid claim ${task.taskId} > /dev/null && ` +
        `claude --session-id ${task.taskId} ${shellQuote(task.prompt)} ` +
        `--allowedTools "Read,Edit,Write,Bash(orchid:*)" --permission-mode dontAsk`,
      // "reopen session" on a finished run in the dashboard.
      reopen: (task) => `claude --resume ${task.taskId}`,
    },
  ],
  ui: [
    // The dashboard is a UI like any other — delete this entry to run without it.
    { port: 1235, entrypoint: "event-orchid/dashboard" },
    { port: 1236, entrypoint: "./ui/notes" },
  ],
} satisfies OrchidConfig;
