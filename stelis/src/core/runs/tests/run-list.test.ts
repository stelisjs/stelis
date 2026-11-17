import { expect, test } from "vite-plus/test";
import type { Envelope } from "../../events/event.js";
import { RunStarted, StepExited } from "../../system/stelis-events.js";
import { testLog } from "../../../testing/index.js";
import { foldRuns, newestRuns, type RunList } from "../run-list.js";

const log = testLog();

const started = (runId: string, tags: Record<string, unknown>, runType = "stelis.step") =>
  log(RunStarted.create({ runId, runType, tags }));

const fold = (entries: Envelope[]): RunList => entries.reduce(foldRuns, new Map() as RunList);

test("lists agent sessions by their type, model and effort and CLI commands by their command line, latest first", () => {
  const implement = started("r1", {
    handler: "stelis.RunAgentSession",
    command: "claude …",
    session: { id: "s1", type: "implement", model: "opus", effort: "medium" },
  });
  const list = fold([
    implement,
    started("r2", { handler: "stelis.ExecuteCliCommand", command: "pnpm lint" }),
    started("r3", {
      handler: "stelis.RunAgentSession",
      command: "claude …",
      session: { id: "s1", type: "commit" },
    }),
  ]);
  expect(list.get("r1")).toEqual({
    runId: "r1",
    command: "stelis.RunAgentSession",
    detail: "implement · opus · medium",
    startedAt: implement.timestamp,
  });
  expect(newestRuns(list).map(({ detail }) => detail)).toEqual([
    "commit",
    "pnpm lint",
    "implement · opus · medium",
  ]);
});

test("runs other handlers or bots started, and entries that start no run, leave the list as it is", () => {
  const list = fold([started("r1", { handler: "stelis.ExecuteCliCommand", command: "true" })]);
  expect(foldRuns(list, started("r2", { handler: "MergeIssue", command: "node merge.ts" }))).toBe(
    list,
  );
  expect(foldRuns(list, started("b1", {}, "stelis.bot.session"))).toBe(list);
  expect(foldRuns(list, log(StepExited.create({ runId: "r1", exitCode: 0 })))).toBe(list);
});
