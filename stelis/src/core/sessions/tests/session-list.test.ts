import { expect, test } from "vite-plus/test";
import type { Envelope } from "../../events/event.js";
import {
  RunFailed,
  RunStarted,
  SessionTurnEnded,
  SessionTurnStarted,
  StepExited,
} from "../../system/stelis-events.js";
import { testLog } from "../../../testing/index.js";
import { foldSessions, sessionsOfType, type SessionList } from "../session-list.js";

const log = testLog();

const run = (runId: string, session: { id: string; type: string; title: string }) =>
  log(RunStarted.create({ runId, runType: "stelis.step", tags: { session } }));

const fold = (entries: Envelope[]): SessionList =>
  entries.reduce(foldSessions, new Map() as SessionList);

test("a session is working from its run's start, idle at its turn end and ended when its process exits", () => {
  const started = run("r1", { id: "s1", type: "fix", title: "1 Fix" });
  const steps = [
    started,
    log(SessionTurnEnded.create({ runId: "r1", sessionId: "s1" })),
    log(SessionTurnStarted.create({ runId: "r1", sessionId: "s1" })),
  ];
  expect(fold(steps).get("s1")).toEqual({
    sessionId: "s1",
    type: "fix",
    title: "1 Fix",
    createdAt: started.timestamp,
    runId: "r1",
    status: "working",
  });
  expect(fold(steps.slice(0, 2)).get("s1")?.status).toBe("idle");
  expect(
    fold([...steps, log(StepExited.create({ runId: "r1", exitCode: 0 }))]).get("s1"),
  ).toMatchObject({ status: "ended" });
  expect(
    fold([started, log(RunFailed.create({ runId: "r1", data: { reason: "restart" } }))]).get("s1")
      ?.status,
  ).toBe("ended");
});

test("a resumed session keeps its type and creation time and follows its newest run", () => {
  const first = run("r1", { id: "s1", type: "fix", title: "1 Fix" });
  const list = fold([
    first,
    log(StepExited.create({ runId: "r1", exitCode: 143 })),
    run("r2", { id: "s1", type: "commit", title: "1 Fix login" }),
    log(StepExited.create({ runId: "r1", exitCode: 143 })),
  ]);
  expect(list.get("s1")).toEqual({
    sessionId: "s1",
    type: "fix",
    title: "1 Fix login",
    createdAt: first.timestamp,
    runId: "r2",
    status: "working",
  });
});

test("runs without a session and entries that change nothing leave the list as it is", () => {
  const list = fold([run("r1", { id: "s1", type: "fix", title: "A" })]);
  expect(
    foldSessions(list, log(RunStarted.create({ runId: "r2", runType: "stelis.step", tags: {} }))),
  ).toBe(list);
  expect(foldSessions(list, log(SessionTurnStarted.create({ runId: "r1", sessionId: "s1" })))).toBe(
    list,
  );
  expect(foldSessions(list, log(StepExited.create({ runId: "other", exitCode: 0 })))).toBe(list);
});

test("a type's sessions are listed newest first by creation", () => {
  const list = fold([
    run("r1", { id: "old", type: "fix", title: "Old" }),
    run("r2", { id: "other", type: "review", title: "Other" }),
    run("r3", { id: "new", type: "fix", title: "New" }),
    run("r4", { id: "old", type: "fix", title: "Old" }),
  ]);
  expect(sessionsOfType(list, "fix").map((session) => session.sessionId)).toEqual(["new", "old"]);
  expect(sessionsOfType(list, "plan")).toEqual([]);
});
