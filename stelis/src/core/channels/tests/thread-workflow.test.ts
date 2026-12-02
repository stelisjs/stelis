import { afterEach, beforeEach, expect, test } from "vite-plus/test";
import { z } from "zod";
import { command } from "../../eventsourcing/definitions/command.js";
import { event } from "../../eventsourcing/definitions/event.js";
import { local } from "../../config/definitions/api.js";
import { defineHandler } from "../../runs/definitions/reaction.js";
import { executeCliCommandHandler } from "../../runs/handlers/execute-cli-command.js";
import {
  AdvanceThreadWorkflow,
  ExecuteCliCommand,
  PostSystemMessage,
  SendChannelMessage,
  StartThreadWorkflow,
  StopChannel,
  StopThreadWorkflow,
} from "../../system/commands/stelis-commands.js";
import {
  ChannelMessageSent,
  ChannelSystemMessagePosted,
  CommandFailed,
  RunFailed,
  RunStarted,
  RunSucceeded,
  StepExited,
  ThreadStageEnded,
  ThreadStageStarted,
  ThreadWorkflowEnded,
  ThreadWorkflowStarted,
} from "../../system/events/stelis-events.js";
import {
  app,
  bots,
  dispatch,
  expectEvents,
  expectProjection,
  expectRejected,
  setupApp,
  steps,
  type FakeBot,
} from "../../../testing/index.js";
import { defineBot } from "../../bots/definitions/bot.js";
import { defineChannel } from "../../bots/definitions/channel.js";
import {
  defineThreadWorkflow,
  describeThreadWorkflow,
  threadWorkflows,
} from "../definitions/thread-workflow.js";
import { channelHandlers } from "../../bots/handlers/chat-handlers.js";
import { threadWorkflowProjection } from "../projections/thread-workflows.js";

const JobRef = z.object({ jobNum: z.number().int().positive() });

const Compile = command("Compile", JobRef);
const Commit = command("Commit", JobRef);
const StartJob = command(
  "StartJob",
  z.object({
    jobNum: z.number().int().positive(),
    threadId: z.string(),
    only: z.array(z.string()).optional(),
  }),
);
const Committed = event("Committed", JobRef);

let prepare: () => string = () => "writer";

const writer = defineBot({
  id: "writer",
  name: "Writer",
  newSession: () => prepare(),
});
const reviewer = defineBot({
  id: "reviewer",
  name: "Reviewer",
  newSession: () => "reviewer",
});

const write = defineThreadWorkflow({
  id: "write",
  info: { name: "Write a CV" },
  stages: [
    {
      name: "WriteCv",
      bot: writer,
      message: "write a cv",
      info: { doing: "is writing a CV" },
    },
    Compile,
    Commit,
  ],
});

const review = defineThreadWorkflow({
  id: "review",
  stages: [{ name: "Review", bot: reviewer, message: "review it" }],
});

const job = defineThreadWorkflow({
  id: "job",
  input: JobRef,
  stages: [write, review],
});

const compileOnly = defineThreadWorkflow({
  id: "compile",
  input: JobRef,
  stages: [Compile],
});

let compile: (stepId: string) => Promise<void> = async () => {};

const workflows = threadWorkflows([job, compileOnly]);

setupApp(
  {
    api: local({ db: "postgres://unused" }),
    events: { Committed },
    commands: { Compile, Commit, StartJob },
    handlers: [
      ...channelHandlers,
      ...workflows.handlers,
      executeCliCommandHandler,
      defineHandler({ trigger: Compile, handler: ({ id }) => compile(id) }),
      defineHandler({
        trigger: Commit,
        handler: async ({ payload }, { emit }) => {
          await emit(Committed.create(payload));
        },
      }),
      defineHandler({
        trigger: StartJob,
        handler: async ({ payload: { jobNum, threadId, only } }) => {
          await job.start({
            channelId: "work",
            threadId,
            input: { jobNum },
            ...(only === undefined ? {} : { only }),
          });
        },
      }),
    ],
    processManagers: workflows.processManagers,
    bots: [writer, reviewer],
    channels: [
      defineChannel({
        id: "work",
        name: "Work",
        bots: [
          { bot: writer, notify: "mentions" },
          { bot: reviewer, notify: "mentions" },
        ],
      }),
    ],
  },
  { beforeEach, afterEach },
);

let threadId: string;

beforeEach(async () => {
  compile = async () => {};
  prepare = () => "writer";
  ({ messageId: threadId } = await dispatch(PostSystemMessage, {
    channelId: "work",
    content: "Job #1",
  }));
});

const writes: FakeBot = (session) =>
  session.say("cv.typ is written", { done: true });

const reviews: FakeBot = (session) => session.say("looks good", { done: true });

const answering = { writer: writes, reviewer: reviews };

const threadMessages = () =>
  app()
    .log.filter((entry) => ChannelSystemMessagePosted.is(entry))
    .flatMap((entry) =>
      ChannelSystemMessagePosted.is(entry) &&
      entry.payload.threadId === threadId
        ? [{ content: entry.payload.content, data: entry.payload.data }]
        : [],
    );

test("flattens nested workflows into stages that keep the id of the workflow listing them", () => {
  expect(
    job.stages.map(({ kind, workflow, name }) => ({ kind, workflow, name })),
  ).toEqual([
    { kind: "bot", workflow: "write", name: "WriteCv" },
    { kind: "command", workflow: "write", name: "Compile" },
    { kind: "command", workflow: "write", name: "Commit" },
    { kind: "bot", workflow: "review", name: "Review" },
  ]);
  expect(
    defineThreadWorkflow({
      id: "again",
      stages: [Compile, compileOnly],
    }).stages.map(({ workflow, name }) => `${workflow}/${name}`),
  ).toEqual(["again/Compile", "compile/Compile"]);
});

test("describes a workflow, its stages and its nested workflows with the info each was given", () => {
  const [writing, reviewing] = [
    {
      id: "write",
      info: { name: "Write a CV" },
      stages: [
        {
          workflow: "write",
          stage: "WriteCv",
          bot: "writer",
          info: { doing: "is writing a CV" },
        },
        { workflow: "write", stage: "Compile" },
        { workflow: "write", stage: "Commit" },
      ],
      nested: [],
    },
    {
      id: "review",
      stages: [{ workflow: "review", stage: "Review", bot: "reviewer" }],
      nested: [],
    },
  ];
  expect(describeThreadWorkflow(job)).toEqual({
    id: "job",
    stages: [...writing.stages, ...reviewing.stages],
    nested: [writing, reviewing],
  });
});

test("refuses a workflow with no stages or with one stage twice", () => {
  expect(() => defineThreadWorkflow({ id: "empty", stages: [] })).toThrow(
    'Thread workflow "empty" has no stages.',
  );
  expect(() =>
    defineThreadWorkflow({ id: "twice", stages: [Compile, Compile] }),
  ).toThrow('Thread workflow "twice" lists stage "Compile" of "twice" twice.');
  expect(() =>
    defineThreadWorkflow({ id: "nested-twice", stages: [write, write] }),
  ).toThrow(/lists stage "WriteCv" of "write" twice/);
});

test("runs a bot stage and two command stages in order, then the next workflow, and ends as succeeded", async () => {
  bots(answering);

  await dispatch(StartJob, { jobNum: 1, threadId });

  expectEvents(ThreadWorkflowStarted, [
    {
      channelId: "work",
      threadId,
      workflow: "job",
      stages: [
        { workflow: "write", stage: "WriteCv", bot: "writer" },
        { workflow: "write", stage: "Compile" },
        { workflow: "write", stage: "Commit" },
        { workflow: "review", stage: "Review", bot: "reviewer" },
      ],
      input: { jobNum: 1 },
    },
  ]);
  expectEvents(ThreadStageStarted, [
    { workflow: "write", stage: "WriteCv", bot: "writer" },
    { workflow: "write", stage: "Compile" },
    { workflow: "write", stage: "Commit" },
    { workflow: "review", stage: "Review", bot: "reviewer" },
  ]);
  expectEvents(ThreadStageEnded, [
    { stage: "WriteCv", status: "succeeded" },
    { stage: "Compile", status: "succeeded" },
    { stage: "Commit", status: "succeeded" },
    { stage: "Review", status: "succeeded" },
  ]);
  expectEvents(ThreadWorkflowEnded, [
    { threadId, workflow: "job", status: "succeeded" },
  ]);
  expectEvents(Committed, [{ jobNum: 1 }]);

  const steps = app()
    .log.filter((entry) => ThreadStageStarted.is(entry))
    .map((entry) => (ThreadStageStarted.is(entry) ? entry.payload.stepId : ""));
  expect(threadMessages()).toEqual([
    {
      content: "@writer write a cv",
      data: { workflow: "write", stage: "WriteCv", status: "started" },
    },
    {
      content: "Compile started",
      data: {
        workflow: "write",
        stage: "Compile",
        stepId: steps[1],
        status: "started",
      },
    },
    {
      content: "Compile succeeded",
      data: {
        workflow: "write",
        stage: "Compile",
        stepId: steps[1],
        status: "succeeded",
      },
    },
    {
      content: "Commit started",
      data: {
        workflow: "write",
        stage: "Commit",
        stepId: steps[2],
        status: "started",
      },
    },
    {
      content: "Commit succeeded",
      data: {
        workflow: "write",
        stage: "Commit",
        stepId: steps[2],
        status: "succeeded",
      },
    },
    {
      content: "@reviewer review it",
      data: { workflow: "review", stage: "Review", status: "started" },
    },
  ]);
  expectProjection(threadWorkflowProjection, {
    [threadId]: {
      workflow: "job",
      status: "succeeded",
      done: ["write", "review"],
      steps: [
        {
          stepId: steps[0],
          stage: "WriteCv",
          status: "succeeded",
          bot: "writer",
          prompt: "@writer write a cv",
          message: "cv.typ is written",
        },
        { stepId: steps[1], stage: "Compile", status: "succeeded" },
        { stepId: steps[2], stage: "Commit", status: "succeeded" },
        {
          stepId: steps[3],
          stage: "Review",
          status: "succeeded",
          bot: "reviewer",
        },
      ],
    },
  });
  const [session] = app()
    .log.filter((entry) => RunStarted.is(entry))
    .flatMap((entry) =>
      RunStarted.is(entry) && entry.payload.tags["bot"] === "writer"
        ? [entry.payload.runId]
        : [],
    );
  expect(session).toBeDefined();
  expect(app().state(threadWorkflowProjection)[threadId]?.steps[0]?.runId).toBe(
    session,
  );
});

test("a bot message without done leaves its stage running when the session succeeds", async () => {
  bots({
    writer: async (session) => {
      await session.say("Which template should I use?");
    },
  });

  await dispatch(StartJob, { jobNum: 1, threadId });

  await expect
    .poll(() => app().log.filter((entry) => RunSucceeded.is(entry)))
    .toHaveLength(1);
  await app().settled();

  expectEvents(ThreadStageStarted, [{ stage: "WriteCv" }]);
  expectEvents(ThreadStageEnded, []);
  expectProjection(threadWorkflowProjection, {
    [threadId]: {
      status: "running",
      steps: [{ stage: "WriteCv", status: "running" }],
    },
  });
});

test("a failed command stage ends the workflow as failed and starts no later stage", async () => {
  bots(answering);
  compile = async () => {
    throw new Error("cv.typ:3: unknown variable");
  };

  await dispatch(StartJob, { jobNum: 1, threadId });

  expectEvents(ThreadStageEnded, [
    { stage: "WriteCv", status: "succeeded" },
    {
      stage: "Compile",
      status: "failed",
      reason: "cv.typ:3: unknown variable",
    },
  ]);
  expectEvents(ThreadWorkflowEnded, [{ workflow: "job", status: "failed" }]);
  expectEvents(ThreadStageStarted, [
    { stage: "WriteCv" },
    { stage: "Compile" },
  ]);
  expectEvents(Committed, []);
  expect(threadMessages().map(({ content }) => content)).toEqual([
    "@writer write a cv",
    "Compile started",
    "Compile failed",
  ]);
  expectProjection(threadWorkflowProjection, {
    [threadId]: {
      status: "failed",
      done: [],
      steps: [
        {},
        {
          stage: "Compile",
          status: "failed",
          output: "cv.typ:3: unknown variable",
        },
      ],
    },
  });
});

test("a command stage whose handler returns at once still ends", async () => {
  await dispatch(StartThreadWorkflow, {
    channelId: "work",
    threadId,
    workflow: "compile",
    input: { jobNum: 1 },
  });

  expectEvents(ThreadStageEnded, [{ stage: "Compile", status: "succeeded" }]);
  expectEvents(ThreadWorkflowEnded, [
    { workflow: "compile", status: "succeeded" },
  ]);
});

test("only runs the named nested workflows, in the order of the definition", async () => {
  bots(answering);

  await dispatch(StartJob, { jobNum: 1, threadId, only: ["review", "write"] });

  expectEvents(ThreadWorkflowStarted, [
    {
      stages: [
        { workflow: "write", stage: "WriteCv" },
        { workflow: "write", stage: "Compile" },
        { workflow: "write", stage: "Commit" },
        { workflow: "review", stage: "Review" },
      ],
    },
  ]);
  expectEvents(ThreadStageStarted, [
    { stage: "WriteCv" },
    { stage: "Compile" },
    { stage: "Commit" },
    { stage: "Review" },
  ]);
});

test("only leaves out the nested workflows it does not name", async () => {
  bots(answering);

  await dispatch(StartJob, { jobNum: 1, threadId, only: ["review"] });

  expectEvents(ThreadWorkflowStarted, [
    { stages: [{ workflow: "review", stage: "Review", bot: "reviewer" }] },
  ]);
  expectEvents(ThreadWorkflowEnded, [{ status: "succeeded" }]);
  expectProjection(threadWorkflowProjection, {
    [threadId]: { done: ["review"] },
  });
});

test("refuses a start in a thread that still runs a workflow", async () => {
  await dispatch(StartJob, { jobNum: 1, threadId });

  await expectRejected(
    StartThreadWorkflow,
    { channelId: "work", threadId, workflow: "review" },
    `Thread ${threadId} is still running "job".`,
  );
});

test("refuses an unknown workflow, an `only` that names no nested workflow, and an input a stage command refuses", async () => {
  await expectRejected(
    StartThreadWorkflow,
    { channelId: "work", threadId, workflow: "missing" },
    'There is no thread workflow "missing".',
  );
  await expectRejected(
    StartThreadWorkflow,
    {
      channelId: "work",
      threadId,
      workflow: "job",
      input: { jobNum: 1 },
      only: ["Compile"],
    },
    'Thread workflow "job" lists no workflow "Compile".',
  );
  await expectRejected(
    StartThreadWorkflow,
    { channelId: "work", threadId, workflow: "job", input: { jobNum: "one" } },
    /^Thread workflow "job" refuses the input/,
  );
  await expectRejected(
    StartThreadWorkflow,
    { channelId: "work", threadId, workflow: "write", input: {} },
    /^Stage "Compile" refuses the input/,
  );
  expectEvents(ThreadWorkflowStarted, []);
});

test("after a second start in the thread, the steps hold the new run and done keeps the workflows that succeeded before", async () => {
  bots({ writer: writes });
  await dispatch(StartJob, { jobNum: 1, threadId, only: ["write"] });
  expectProjection(threadWorkflowProjection, {
    [threadId]: { done: ["write"] },
  });

  await dispatch(StartJob, { jobNum: 1, threadId, only: ["review"] });

  expectProjection(threadWorkflowProjection, {
    [threadId]: {
      status: "running",
      done: ["write"],
      steps: [{ stage: "Review", status: "running" }],
    },
  });
  expect(app().state(threadWorkflowProjection)[threadId]?.steps).toHaveLength(
    1,
  );
});

const sessionOf = (bot: string): string | undefined =>
  app()
    .log.flatMap((entry) =>
      RunStarted.is(entry) && entry.payload.tags["bot"] === bot
        ? [entry.payload.runId]
        : [],
    )
    .at(-1);

test("a stop during a bot stage ends the stage and the workflow as stopped and stops the bot's session", async () => {
  await dispatch(StartJob, { jobNum: 1, threadId });
  const session = sessionOf("writer");
  expect(session).toBeDefined();

  expect(
    await dispatch(StopThreadWorkflow, { channelId: "work", threadId }),
  ).toEqual({ stopped: true });

  const [, stopped] = threadMessages();
  expect(stopped).toEqual({
    content: "Write cv stopped",
    data: {
      workflow: "write",
      stage: "WriteCv",
      stepId: expect.any(String),
      status: "failed",
      stopped: true,
    },
  });
  expectEvents(ThreadStageEnded, [
    {
      stage: "WriteCv",
      status: "failed",
      stopped: true,
      reason: "The workflow was stopped.",
    },
  ]);
  expectEvents(ThreadWorkflowEnded, [
    { workflow: "job", status: "failed", stopped: true },
  ]);
  expectEvents(RunFailed, [{ runId: session, data: { stopped: true } }]);
  expectProjection(threadWorkflowProjection, {
    [threadId]: {
      status: "failed",
      stopped: true,
      steps: [{ stage: "WriteCv", status: "failed", stopped: true }],
    },
  });
});

test("a stop during a command stage kills its process, and the command failing afterwards ends no stage", async () => {
  bots(answering);
  steps(() => new Promise(() => {}));
  compile = async (stepId) => {
    await ExecuteCliCommand.call({
      command: "typst compile cv.typ",
      tags: { stepId },
      throws: true,
    });
  };
  await dispatch(StartJob, { jobNum: 1, threadId });
  const step = app().state(threadWorkflowProjection)[threadId]?.steps[1];
  expect(step).toMatchObject({ stage: "Compile", status: "running" });
  expect(step?.runId).toBeDefined();

  expect(
    await dispatch(StopThreadWorkflow, { channelId: "work", threadId }),
  ).toEqual({ stopped: true });

  expectEvents(StepExited, [{ runId: step?.runId, exitCode: 143 }]);
  await expect
    .poll(() =>
      app().log.filter(
        (entry) =>
          CommandFailed.is(entry) && entry.payload.command === "Compile",
      ),
    )
    .toHaveLength(1);
  expectEvents(ThreadStageEnded, [
    { stage: "WriteCv", status: "succeeded" },
    {
      stage: "Compile",
      status: "failed",
      stopped: true,
      reason: "The workflow was stopped.",
    },
  ]);
  expectEvents(ThreadWorkflowEnded, [{ status: "failed", stopped: true }]);
  expectEvents(Committed, []);
  expect(threadMessages().map(({ content }) => content)).toEqual([
    "@writer write a cv",
    "Compile started",
    "Compile stopped",
  ]);
});

test("a done message from the bot after the stop ends no stage", async () => {
  let finish = () => {};
  const finishing = new Promise<void>((resolve) => (finish = resolve));
  bots({
    writer: async (session) => {
      await finishing;
      await session.say("cv.typ is written", { done: true });
    },
  });
  await dispatch(StartJob, { jobNum: 1, threadId });

  await dispatch(StopThreadWorkflow, { channelId: "work", threadId });
  finish();

  await expect
    .poll(() =>
      app().log.filter(
        (entry) => ChannelMessageSent.is(entry) && entry.payload.done === true,
      ),
    )
    .toHaveLength(1);
  expectEvents(ThreadStageEnded, [{ stage: "WriteCv", stopped: true }]);
  expectEvents(ThreadStageStarted, [{ stage: "WriteCv" }]);
});

test("a stop in a thread without a running workflow answers that it stopped nothing and appends nothing", async () => {
  const before = app().log.length;

  expect(
    await dispatch(StopThreadWorkflow, { channelId: "work", threadId }),
  ).toEqual({ stopped: false });

  expect(
    app()
      .log.slice(before)
      .filter(
        ({ kind, type }) =>
          kind !== "command" && !type.startsWith("stelis.Command"),
      ),
  ).toEqual([]);
});

test("after a stop, the thread starts a workflow again and done keeps the workflows that succeeded before", async () => {
  bots({ writer: writes });
  await dispatch(StartJob, { jobNum: 1, threadId, only: ["write"] });
  bots({});
  await dispatch(StartJob, { jobNum: 1, threadId, only: ["review"] });

  await dispatch(StopThreadWorkflow, { channelId: "work", threadId });

  expectProjection(threadWorkflowProjection, {
    [threadId]: { status: "failed", stopped: true, done: ["write"] },
  });
  await dispatch(StartJob, { jobNum: 1, threadId, only: ["review"] });
  expectProjection(threadWorkflowProjection, {
    [threadId]: {
      status: "running",
      done: ["write"],
      steps: [{ stage: "Review", status: "running" }],
    },
  });
});

const sessionAdvances = () =>
  app().log.filter(
    (entry) =>
      AdvanceThreadWorkflow.is(entry) && entry.payload.cause === "session",
  );

const positionOf = (type: { is(entry: unknown): boolean }): number => {
  const entry = app().log.find((each) => type.is(each));
  if (entry === undefined) {
    throw new Error("The log holds no such entry.");
  }
  return entry.position;
};

test("a bot session that fails ends its stage and the workflow as failed with the session's reason", async () => {
  bots({
    writer: () => {
      throw new Error("out of tokens");
    },
  });

  await dispatch(StartJob, { jobNum: 1, threadId });

  await expect
    .poll(() => app().state(threadWorkflowProjection)[threadId]?.status)
    .toBe("failed");
  expectEvents(ThreadStageEnded, [
    {
      stage: "WriteCv",
      status: "failed",
      reason: "The session exited with code 1.",
    },
  ]);
  expectEvents(ThreadWorkflowEnded, [{ workflow: "job", status: "failed" }]);
  expectEvents(ThreadStageStarted, [{ stage: "WriteCv" }]);
  expectEvents(Committed, []);
  const [, failed] = threadMessages();
  expect(failed).toEqual({
    content: "Write cv failed",
    data: {
      workflow: "write",
      stage: "WriteCv",
      stepId: expect.any(String),
      status: "failed",
      reason: "The session exited with code 1.",
    },
  });
  expectProjection(threadWorkflowProjection, {
    [threadId]: {
      status: "failed",
      done: [],
      steps: [
        {
          stage: "WriteCv",
          status: "failed",
          output: "The session exited with code 1.",
        },
      ],
    },
  });
});

test("a bot session stopped from the chat ends its stage and the workflow as stopped", async () => {
  await dispatch(StartJob, { jobNum: 1, threadId });

  await dispatch(StopChannel, { channelId: "work", threadId });

  await expect
    .poll(() => app().state(threadWorkflowProjection)[threadId]?.status)
    .toBe("failed");
  expectEvents(ThreadStageEnded, [
    {
      stage: "WriteCv",
      status: "failed",
      stopped: true,
      reason: "The session was stopped.",
    },
  ]);
  expectEvents(ThreadWorkflowEnded, [
    { workflow: "job", status: "failed", stopped: true },
  ]);
  const [, stopped] = threadMessages();
  expect(stopped).toEqual({
    content: "Write cv stopped",
    data: {
      workflow: "write",
      stage: "WriteCv",
      stepId: expect.any(String),
      status: "failed",
      stopped: true,
      reason: "The session was stopped.",
    },
  });
  expect(app().log.filter((entry) => StopChannel.is(entry))).toHaveLength(1);
});

test("a bot session that cannot be prepared ends its stage, though it fails before the stage's start is on the log", async () => {
  prepare = () => {
    throw new Error("no template");
  };

  await dispatch(StartJob, { jobNum: 1, threadId });

  await expect
    .poll(() => app().state(threadWorkflowProjection)[threadId]?.status)
    .toBe("failed");
  expect(positionOf(RunFailed)).toBeLessThan(positionOf(ThreadStageStarted));
  expectEvents(ThreadStageEnded, [
    {
      stage: "WriteCv",
      status: "failed",
      reason: "The session could not be prepared: no template",
    },
  ]);
  expectEvents(ThreadWorkflowEnded, [{ status: "failed" }]);
});

test("when the bot asks a question, the failure of the session that answers it ends the stage", async () => {
  let started = 0;
  bots({
    writer: async (session) => {
      started += 1;
      if (started === 1) {
        await session.say("Which template should I use?");
        return;
      }
      throw new Error("out of tokens");
    },
  });
  await dispatch(StartJob, { jobNum: 1, threadId });

  await dispatch(SendChannelMessage, {
    channelId: "work",
    threadId,
    content: "@writer the classic one",
  });

  await expect
    .poll(() => app().state(threadWorkflowProjection)[threadId]?.status)
    .toBe("failed");
  expect(started).toBe(2);
  expect(app().state(threadWorkflowProjection)[threadId]?.steps[0]?.runId).toBe(
    sessionOf("writer"),
  );
  expectEvents(ThreadStageEnded, [
    {
      stage: "WriteCv",
      status: "failed",
      reason: "The session exited with code 1.",
    },
  ]);
});

test("a failed session of another bot in the thread ends no stage", async () => {
  bots({
    reviewer: () => {
      throw new Error("out of tokens");
    },
  });
  await dispatch(StartJob, { jobNum: 1, threadId });

  await dispatch(SendChannelMessage, {
    channelId: "work",
    threadId,
    content: "@reviewer have a look",
  });

  await expect
    .poll(() => app().log.filter((entry) => RunFailed.is(entry)))
    .toHaveLength(1);
  await app().settled();
  expect(sessionAdvances()).toEqual([]);
  expectEvents(ThreadStageEnded, []);
  expectProjection(threadWorkflowProjection, {
    [threadId]: {
      status: "running",
      steps: [{ stage: "WriteCv", status: "running" }],
    },
  });
});

test("a failed process of a command stage ends its stage through the command alone", async () => {
  bots(answering);
  steps(() => {
    throw new Error("typst crashed");
  });
  compile = async (stepId) => {
    await ExecuteCliCommand.call({
      command: "typst compile cv.typ",
      tags: { stepId },
      throws: true,
    });
  };

  await dispatch(StartJob, { jobNum: 1, threadId });

  await expect
    .poll(() => app().state(threadWorkflowProjection)[threadId]?.status)
    .toBe("failed");
  expect(
    app().log.some(
      (entry) =>
        RunFailed.is(entry) &&
        entry.payload.runId ===
          app().state(threadWorkflowProjection)[threadId]?.steps[1]?.runId,
    ),
  ).toBe(true);
  expect(sessionAdvances()).toEqual([]);
  expectEvents(ThreadStageEnded, [
    { stage: "WriteCv", status: "succeeded" },
    { stage: "Compile", status: "failed" },
  ]);
});

test("after a failed bot stage, the thread starts a workflow again", async () => {
  bots({
    writer: () => {
      throw new Error("out of tokens");
    },
  });
  await dispatch(StartJob, { jobNum: 1, threadId });
  await expect
    .poll(() => app().state(threadWorkflowProjection)[threadId]?.status)
    .toBe("failed");
  bots(answering);

  await dispatch(StartJob, { jobNum: 1, threadId });

  await expect
    .poll(() => app().state(threadWorkflowProjection)[threadId]?.status)
    .toBe("succeeded");
});

test("a bot session the boot sweep fails ends its stage", async () => {
  await dispatch(StartJob, { jobNum: 1, threadId });

  await app().sweepSessions();

  await expect
    .poll(() => app().state(threadWorkflowProjection)[threadId]?.status)
    .toBe("failed");
  expectEvents(ThreadStageEnded, [
    {
      stage: "WriteCv",
      status: "failed",
      reason: "The session did not survive the last `stelis start`.",
    },
  ]);
  expectEvents(ThreadWorkflowEnded, [{ status: "failed" }]);
});
