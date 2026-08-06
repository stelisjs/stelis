// The `dev-workflow` template's participants, declared as a project the tests can
// boot: the same events, tasks, pipelines and feeder, on an ephemeral port and
// against this test's Postgres. No `ui` entry — the flow under test is the log, and
// serving the React apps would want Vite and two fixed ports.
import type { OrchidConfig } from "event-orchid";
import * as events from "../../../../templates/dev-workflow/events/events.ts";
import * as tasks from "../../../../templates/dev-workflow/tasks/tasks.ts";
import { finishBranch } from "../../../../templates/dev-workflow/pipelines/finishBranch.ts";
import { implementIssue } from "../../../../templates/dev-workflow/pipelines/implementIssue.ts";
import { githubWatcher } from "../../../../templates/dev-workflow/feeders/githubWatcher.ts";

export default {
  port: Number(process.env.ORCHID_PORT ?? 0),
  db: process.env.DATABASE_URL ?? "postgres://orchid:orchid@localhost:5432/orchid",
  events,
  tasks,
  pipelines: [implementIssue, finishBranch],
  feeders: [githubWatcher],
} satisfies OrchidConfig;
