// A project whose `chore` tasks get a task session each. Port and db come from
// the environment so the test can bind an ephemeral port and point at its own
// Postgres.
import { z } from "zod";
import {
  definePipeline,
  event,
  shellQuote,
  task,
  type OrchidConfig,
  type PipelineSetup,
} from "event-orchid";

const ChoreRequested = event("ChoreRequested", z.object({ prompt: z.string() }));
const ChoreDone = event("ChoreDone", z.object({ summary: z.string() }));
const ChoreFailed = event("ChoreFailed", z.object({ reason: z.string() }));

const chore = task({
  input: z.object({ prompt: z.string() }),
  onSuccess: ChoreDone,
  onFail: ChoreFailed,
  prompt: ({ taskId, input }) =>
    `${input.prompt}\n\nFinish with: orchid success --task ${taskId} --data '{"summary": "…"}'`,
});

// Worked by hand alone: a type no session entry names must still behave as it
// did before this project declared any.
const groom = task({
  input: z.object({ prompt: z.string() }),
  onSuccess: ChoreDone,
  onFail: ChoreFailed,
  prompt: ({ input }) => input.prompt,
});

const tasks = { chore, groom };

interface Context {
  prompt: string;
}

// A run whose only step is a session's: both of its outcomes are final states, so
// what the session leaves behind is what decides whether the run ends.
const tidyOnRequest = definePipeline({
  name: "tidyOnRequest",
  trigger: ChoreRequested,
  input: (requested) => ({ prompt: requested.payload.prompt }),
  machine: (setup: PipelineSetup<typeof tasks>) =>
    setup({
      types: { context: {} as Context, input: {} as Context },
      actions: {
        dispatchChore: ({ context, tasks }) => tasks.chore({ prompt: context.prompt }),
      },
    }).createMachine({
      id: "tidyOnRequest",
      context: ({ input }) => input,
      initial: "tidying",
      states: {
        tidying: {
          entry: "dispatchChore",
          on: { ChoreDone: "tidied", ChoreFailed: "failed" },
        },
        tidied: { type: "final" },
        failed: { type: "final" },
      },
    }),
});

export default {
  port: Number(process.env.ORCHID_PORT ?? 0),
  db: process.env.DATABASE_URL ?? "postgres://orchid:orchid@localhost:5432/orchid",
  events: { ChoreRequested, ChoreDone, ChoreFailed },
  tasks,
  pipelines: [tidyOnRequest],
  sessionConfig: [
    {
      types: ["chore"],
      maxConcurrent: 1,
      // The claim in front marks the task as being worked under the session's
      // origin; `exec` puts the agent in the shell's place, so shutdown's SIGTERM
      // reaches it rather than a shell that would swallow it.
      command: (task) =>
        `orchid claim ${task.taskId} && exec claude ${shellQuote(task.prompt)}`,
    },
  ],
} satisfies OrchidConfig;
