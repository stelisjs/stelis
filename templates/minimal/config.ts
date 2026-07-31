// What this project declares to orchid. Everything listed here is hosted by
// `orchid start`; anything not listed can still run standalone against the
// server's HTTP API.
import type { OrchidConfig } from "event-orchid";
import * as events from "./events/events.ts";
import * as tasks from "./tasks/tasks.ts";
import { noteOnTick } from "./pipelines/noteOnTick.ts";
import { timer } from "./feeders/timer.ts";

export default {
  port: 1234,
  db: process.env.DATABASE_URL ?? "postgres://orchid:orchid@localhost:5432/orchid",
  // The registry: an append is validated against it, and nothing outside it is
  // accepted from a UI.
  events,
  tasks,
  pipelines: [noteOnTick],
  feeders: [timer],
  launch: [
    // The worker: one claude session that claims a task every minute
    // (`/loop 1m /work`, see .claude/commands/work.md). It runs in a real
    // terminal on the dashboard's launch tab — watch it, type into it. Delete
    // this entry to bring your own sessions instead.
    {
      name: "claude-worker",
      command: "claude",
      args: [
        "--model",
        "opus",
        "--effort",
        "medium",
        "--permission-mode",
        "acceptEdits",
        "/loop 1m /work",
      ],
    },
  ],
  ui: [
    // The dashboard is a UI like any other — delete this entry to run without it.
    { port: 1235, entrypoint: "event-orchid/dashboard" },
    { port: 1236, entrypoint: "./ui/notes" },
  ],
} satisfies OrchidConfig;
