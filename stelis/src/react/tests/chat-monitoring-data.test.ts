import { beforeEach, expect, test } from "vite-plus/test";
import type { Envelope } from "../../core/eventsourcing/definitions/event.js";
import {
  BOT_SESSION_RUN_TYPE,
  STEP_RUN_TYPE,
} from "../../core/system/definitions/stelis-runs.js";
import {
  activitySource,
  activityTitle,
  createMonitoring,
  type ActivityItem,
} from "../chat-monitoring-data.js";

let position = 0;
beforeEach(() => {
  position = 0;
});
function event(
  type: string,
  payload: unknown = {},
  extra: Partial<Envelope> = {},
): Envelope {
  position++;
  return {
    id: `e-${position}`,
    kind: "event",
    type,
    payload,
    correlationId: "story",
    origin: "server",
    timestamp: new Date(Date.UTC(2026, 9, 10, 12, 0, position)),
    position,
    streamId: "$all",
    ...extra,
  };
}

const summary = (item: ActivityItem) => [item.id, item.status, item.failure];

function feed(events: Envelope[]) {
  const fold = createMonitoring();
  for (const entry of events) {
    fold.fold(entry);
  }
  return fold.snapshot().items;
}

test("a run is one row from its start, carrying its outcome; its lifecycle events are not rows", () => {
  const items = feed([
    event(
      "stelis.RunStarted",
      {
        runId: "step-1",
        runType: STEP_RUN_TYPE,
        tags: {
          commandId: "c-1",
          handler: "WriteNote",
          command: "claude -p 'write a line'",
          cwd: "/work",
        },
      },
      { origin: "handler:WriteNote" },
    ),
    event(
      "notes.LineWritten",
      { line: "hi" },
      { runId: "step-1", origin: "handler:WriteNote" },
    ),
    event("stelis.RunSucceeded", { runId: "step-1", data: { exitCode: 0 } }),
  ]);
  expect(items.map(summary)).toEqual([
    ["run-step-1", "succeeded", false],
    ["event-e-2", "recorded", false],
  ]);
  const run = items[0]!;
  expect(activityTitle(run)).toBe("WriteNote");
  expect(run.session).toMatchObject({
    handler: "WriteNote",
    commandId: "c-1",
    step: 1,
    command: "claude -p 'write a line'",
    cwd: "/work",
    reopenable: false,
  });
  expect(run.entry.timestamp).toEqual(
    new Date(Date.UTC(2026, 9, 10, 12, 0, 1)),
  );
  expect(run.finishedAt).toEqual(new Date(Date.UTC(2026, 9, 10, 12, 0, 3)));
  expect(
    run.events!.slice(0, run.eventCount).map((entry) => entry.type),
  ).toEqual(["stelis.RunStarted", "notes.LineWritten", "stelis.RunSucceeded"]);
  expect(run.run?.data).toEqual({ exitCode: 0 });
});

test("steps are numbered per command and bot sessions name their bot", () => {
  const items = feed([
    event(
      "stelis.RunStarted",
      {
        runId: "a",
        runType: STEP_RUN_TYPE,
        tags: { commandId: "c-1", handler: "Tick" },
      },
      { origin: "handler:Tick" },
    ),
    event(
      "stelis.RunStarted",
      {
        runId: "b",
        runType: STEP_RUN_TYPE,
        tags: { commandId: "c-1", handler: "Tick" },
      },
      { origin: "handler:Tick" },
    ),
    event(
      "stelis.RunStarted",
      {
        runId: "c",
        runType: STEP_RUN_TYPE,
        tags: { commandId: "c-2", handler: "Tick" },
      },
      { origin: "handler:Tick" },
    ),
    event(
      "stelis.RunStarted",
      {
        runId: "s",
        runType: BOT_SESSION_RUN_TYPE,
        tags: { bot: "notes", reopenTerminal: "claude" },
      },
      { origin: "bot:notes" },
    ),
  ]);
  expect(
    items.map(({ session }) => [session?.handler, session?.step, session?.bot]),
  ).toEqual([
    ["Tick", 1, undefined],
    ["Tick", 2, undefined],
    ["Tick", 1, undefined],
    [undefined, undefined, "notes"],
  ]);
  expect(activityTitle(items[3]!)).toBe("notes");
  expect(items[3]!.session?.reopenable).toBe(true);
});

test("a failed run and failure events are flagged; a run's own failure events flag the run, not their row", () => {
  const items = feed([
    event("stelis.RunStarted", {
      runId: "x",
      runType: STEP_RUN_TYPE,
      tags: {},
    }),
    event("stelis.RunFailed", { runId: "x", data: { exitCode: 1 } }),
    event("stelis.RunStarted", {
      runId: "y",
      runType: STEP_RUN_TYPE,
      tags: {},
    }),
    event("stelis.RunSucceeded", { runId: "y", data: {} }),
    event("stelis.RunCompletionRejected", { runId: "y", issues: [] }),
    event("stelis.CommandRejected", {
      commandId: "c",
      command: "Do",
      reason: "no",
    }),
    event("stelis.ProcessManagerFailed", {
      processManagerId: "p",
      name: "tick",
      reason: "boom",
    }),
  ]);
  expect(items.map(summary)).toEqual([
    ["run-x", "failed", true],
    ["run-y", "succeeded", true],
    ["event-e-5", "recorded", false],
    ["event-e-6", "recorded", true],
    ["event-e-7", "recorded", true],
  ]);
  expect(items[1]!.finishedAt).toEqual(
    new Date(Date.UTC(2026, 9, 10, 12, 0, 4)),
  );
});

test("the counts follow the rows, one per kind", () => {
  const fold = createMonitoring();
  for (const entry of [
    event(
      "stelis.RunStarted",
      {
        runId: "x",
        runType: STEP_RUN_TYPE,
        tags: { commandId: "c-1", handler: "Tick" },
      },
      { origin: "handler:Tick" },
    ),
    event("stelis.RunFailed", { runId: "x", data: { exitCode: 1 } }),
    event(
      "stelis.StepExited",
      { runId: "x", exitCode: 1 },
      { runId: "x", origin: "handler:Tick" },
    ),
    event("stelis.RunStarted", {
      runId: "y",
      runType: BOT_SESSION_RUN_TYPE,
      tags: {},
    }),
    event("notes.Write", {}, { kind: "command" }),
  ]) {
    fold.fold(entry);
  }
  const { items, counts, running } = fold.snapshot();
  expect(items.map(summary)).toEqual([
    ["run-x", "failed", true],
    ["event-e-3", "recorded", false],
    ["run-y", "running", false],
    ["command-e-5", "sent", false],
  ]);
  expect(counts).toEqual({ event: 1, command: 1, run: 2 });
  expect(running).toBe(1);
});

test("steps count handler steps only, numbered as the chat's terminals number them", () => {
  const items = feed([
    event(
      "stelis.RunStarted",
      {
        runId: "s",
        runType: BOT_SESSION_RUN_TYPE,
        tags: { bot: "notes", commandId: "c-1" },
      },
      { origin: "handler:Tick" },
    ),
    event(
      "stelis.RunStarted",
      {
        runId: "a",
        runType: STEP_RUN_TYPE,
        tags: { commandId: "c-1", handler: "Tick" },
      },
      { origin: "handler:Tick" },
    ),
  ]);
  expect(
    items.map((item) => [item.session?.step, activityTitle(item)]),
  ).toEqual([
    [undefined, "notes"],
    [1, "Tick"],
  ]);
});

test("a row that changes is replaced, leaving earlier snapshots as they were", () => {
  const fold = createMonitoring();
  fold.fold(
    event("stelis.RunStarted", {
      runId: "x",
      runType: STEP_RUN_TYPE,
      tags: {},
    }),
  );
  const [before] = fold.snapshot().items;
  fold.fold(event("stelis.RunSucceeded", { runId: "x", data: {} }));
  const [after] = fold.snapshot().items;
  expect(after).not.toBe(before);
  expect([before!.status, before!.eventCount]).toEqual(["running", 1]);
  expect([after!.status, after!.eventCount]).toEqual(["succeeded", 2]);
});

test("commands are rows of their own and snapshots are fresh arrays over a shared feed", () => {
  const fold = createMonitoring();
  fold.fold(event("Tick", { n: 1 }, { origin: "ui:notes" }));
  const first = fold.snapshot().items;
  fold.fold(event("RequestTick", {}, { kind: "command", origin: "ui" }));
  const second = fold.snapshot().items;
  expect(first).toHaveLength(1);
  expect(second.map(summary)).toEqual([
    ["event-e-1", "recorded", false],
    ["command-e-2", "sent", false],
  ]);
  expect(second[1]!.kind).toBe("command");
});

test("sources split the origin into who and which; internal writers have none", () => {
  expect(activitySource("process-manager:tick")).toEqual({
    kind: "process-manager",
    name: "tick",
  });
  expect(activitySource("bot:notes")).toEqual({ kind: "bot", name: "notes" });
  expect(activitySource("ui")).toEqual({ kind: "ui" });
  expect(activitySource("server")).toBeUndefined();
});
