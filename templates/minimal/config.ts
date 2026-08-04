// What this project declares to orchid. Everything listed here is hosted by
// `orchid start`; anything not listed can still run standalone against the
// server's HTTP API.
import { shellQuote, type OrchidConfig } from "event-orchid";
import * as events from "./events/events.ts";
import * as tasks from "./tasks/tasks.ts";
import { noteOnTick } from "./pipelines/noteOnTick.ts";

export default {
  port: 1234,
  db: process.env.DATABASE_URL ?? "postgres://orchid:orchid@localhost:5432/orchid",
  // The registry: an append is validated against it, and nothing outside it is
  // accepted from a UI.
  events,
  tasks,
  pipelines: [noteOnTick],
  crons: {
    tick: { cron: "* * * * *", script: "scripts/tick.ts" },
  },
  sessionConfig: [
    {
      types: ["appendNote"],
      // One at a time: further ticks queue and are worked oldest first.
      maxConcurrent: 1,
      // Written as a function of the task, so the task's own prompt goes on the
      // command line — `shellQuote` because a prompt is prose, with quotes and
      // newlines in it, and this is one shell string. The claim in front marks the
      // task as being worked and records the checkpoint the outcome's diff is
      // measured against.
      //
      // The shell the session gets is `orchid` and nothing else: the prompt asks
      // for `orchid success` / `ask` / `fail`, and `Bash(orchid:*)` is exactly
      // that much.
      command: (task) =>
        `orchid claim ${task.taskId} > /dev/null && ` +
        `claude -p ${shellQuote(task.prompt)} --allowedTools "Read,Edit,Write,Bash(orchid:*)"`,
    },
  ],
  ui: [
    // The dashboard is a UI like any other — delete this entry to run without it.
    { port: 1235, entrypoint: "event-orchid/dashboard" },
    { port: 1236, entrypoint: "./ui/notes" },
  ],
} satisfies OrchidConfig;
