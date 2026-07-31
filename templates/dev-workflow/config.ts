// What this project declares to orchid. Everything listed here is hosted by
// `orchid start`; anything not listed can still run standalone against the
// server's HTTP API.
import type { OrchidConfig } from "event-orchid";
import * as events from "./events/events.ts";
import * as tasks from "./tasks/tasks.ts";
import { implementIssue } from "./pipelines/implementIssue.ts";
import { finishBranch } from "./pipelines/finishBranch.ts";
import { githubWatcher } from "./feeders/githubWatcher.ts";

export default {
  port: 1234,
  db: process.env.DATABASE_URL ?? "postgres://orchid:orchid@localhost:5432/orchid",
  // The registry: an append is validated against it, and nothing outside it is
  // accepted from a UI.
  events,
  tasks,
  pipelines: [implementIssue, finishBranch],
  feeders: [githubWatcher],
  ui: [
    // The dashboard is a UI like any other — delete this entry to run without it.
    { port: 1235, entrypoint: "event-orchid/dashboard" },
    { port: 1236, entrypoint: "./ui/issues" },
  ],
} satisfies OrchidConfig;
