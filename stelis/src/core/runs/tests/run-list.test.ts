import { expect, test } from "vite-plus/test";
import type { Envelope } from "../../eventsourcing/definitions/event.js";
import {
  RunStarted,
  SessionTitled,
  SessionTurnEnded,
  SessionTurnStarted,
  StepExited,
} from "../../system/events/stelis-events.js";
import { testLog } from "../../../testing/index.js";
import { foldRuns, newestRuns, type RunList } from "../projections/run-list.js";

const log = testLog();

const started = (
  runId: string,
  tags: Record<string, unknown>,
  runType = "stelis.step",
) => log(RunStarted.create({ runId, runType, tags }));

const fold = (entries: Envelope[]): RunList =>
  entries.reduce(foldRuns, {} as RunList);

test("lists agent sessions by their type, model and effort and CLI commands by their command line, latest first", () => {
  const implement = started("r1", {
    handler: "stelis.RunAgentSession",
    command: "claude …",
    session: { id: "s1", type: "implement", model: "opus", effort: "medium" },
  });
  const list = fold([
    implement,
    started("r2", {
      handler: "stelis.ExecuteCliCommand",
      command: "pnpm lint",
    }),
    started("r3", {
      handler: "stelis.RunAgentSession",
      command: "claude …",
      session: { id: "s1", type: "commit" },
    }),
  ]);
  expect(list["r1"]).toEqual({
    runId: "r1",
    command: "stelis.RunAgentSession",
    detail: "implement · opus · medium",
    correlationId: implement.correlationId,
    startedAt: implement.timestamp.toISOString(),
    status: "inProgress",
  });
  expect(newestRuns(list).map(({ detail }) => detail)).toEqual([
    "commit",
    "pnpm lint",
    "implement · opus · medium",
  ]);
});

test("runs other handlers or bots started, and entries about unlisted runs, leave the list as it is", () => {
  const list = fold([
    started("r1", { handler: "stelis.ExecuteCliCommand", command: "true" }),
  ]);
  expect(
    foldRuns(
      list,
      started("r2", { handler: "MergeIssue", command: "node merge.ts" }),
    ),
  ).toBe(list);
  expect(foldRuns(list, started("b1", {}, "stelis.bot.session"))).toBe(list);
  expect(
    foldRuns(list, log(StepExited.create({ runId: "b1", exitCode: 0 }))),
  ).toBe(list);
  expect(
    foldRuns(
      list,
      log(SessionTurnStarted.create({ runId: "r1", sessionId: "s1" })),
    ),
  ).toBe(list);
});

test("a session is idle once its turn ends, in progress again when the next turn starts, and exited when its process exits", () => {
  const session = {
    handler: "stelis.RunAgentSession",
    session: { id: "s1", type: "implement" },
  };
  const statuses = [
    started("r1", session),
    log(SessionTurnStarted.create({ runId: "r1", sessionId: "s1" })),
    log(SessionTurnEnded.create({ runId: "r1", sessionId: "s1" })),
    log(SessionTurnStarted.create({ runId: "r1", sessionId: "s1" })),
    log(
      SessionTurnEnded.create({
        runId: "r1",
        sessionId: "s1",
        message: "Done.",
      }),
    ),
    log(StepExited.create({ runId: "r1", exitCode: 0 })),
  ].map((_, index, entries) => fold(entries.slice(0, index + 1))["r1"]!.status);
  expect(statuses).toEqual([
    "inProgress",
    "inProgress",
    "idle",
    "inProgress",
    "idle",
    "exited",
  ]);
});

test("an agent session's run takes the title Claude gave its conversation", () => {
  const session = {
    handler: "stelis.RunAgentSession",
    session: { id: "s1", type: "implement" },
  };
  const list = fold([
    started("r1", session),
    log(
      SessionTitled.create({
        runId: "r1",
        sessionId: "s1",
        title: "Fix the parser",
      }),
    ),
  ]);
  expect(list["r1"]).toMatchObject({
    detail: "implement",
    title: "Fix the parser",
  });
  expect(
    foldRuns(
      list,
      log(
        SessionTitled.create({
          runId: "r1",
          sessionId: "s1",
          title: "Fix the parser",
        }),
      ),
    ),
  ).toBe(list);
  expect(
    foldRuns(
      list,
      log(
        SessionTitled.create({ runId: "r2", sessionId: "s2", title: "Other" }),
      ),
    ),
  ).toBe(list);
});
