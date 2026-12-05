import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { z } from "zod";
import { command } from "../../eventsourcing/definitions/command.js";
import { event } from "../../eventsourcing/definitions/event.js";
import { local } from "../../config/definitions/api.js";
import { defineHandler } from "../../runs/definitions/reaction.js";
import { executeCliCommandHandler } from "../../runs/handlers/execute-cli-command.js";
import {
  AnswerStage,
  ExecuteCliCommand,
  FinishStage,
  ListWorkflows,
  RunStageSession,
  StartWorkflow,
  StopWorkflow,
} from "../../system/commands/stelis-commands.js";
import {
  ChannelOpened,
  ChannelSystemMessagePosted,
  CommandFailed,
  CommandHandled,
  RunFailed,
  RunStarted,
  SessionTurnEnded,
  SessionTurnStarted,
  StageAnswered,
  StageEnded,
  StageStarted,
  StepExited,
  WorkflowEnded,
  WorkflowStarted,
} from "../../system/events/stelis-events.js";
import {
  app,
  dispatch,
  emit,
  endTurn,
  expectEvents,
  expectRejected,
  setupApp,
  steps,
  testLog,
  type TestStep,
} from "../../../testing/index.js";
import { defineBot } from "../../bots/definitions/bot.js";
import {
  defineWorkflow,
  describeWorkflow,
  type PartSpec,
} from "../definitions/workflow.js";
import { channelHandlers } from "../../bots/handlers/chat-handlers.js";
import {
  attentionOf,
  foldWorkflows,
  latestRun,
  workflowProjection,
  type WorkflowRuns,
} from "../projections/workflows.js";

const JobRef = z.object({ jobNum: z.number().int().positive() });

const Compile = command("Compile", JobRef);
const Commit = command("Commit", JobRef);
const StartJob = command(
  "StartJob",
  z.object({
    jobNum: z.number().int().positive(),
    cwd: z.string().optional(),
  }),
);
const Committed = event("Committed", JobRef);

const writer = defineBot({
  id: "writer",
  name: "Writer",
  instructions: "You write CVs.",
  newSession: ({ prompt, runId, resume }) =>
    `writer ${resume === undefined ? `--session-id ${runId}` : `--resume ${resume}`}\n${prompt}`,
  reopenTerminal: ({ resume, runId }) => `writer --resume ${resume ?? runId}`,
});
const reviewer = defineBot({
  id: "reviewer",
  name: "Reviewer",
  cwd: "/bots/reviewer",
  newSession: () => "reviewer",
});
const assistant = defineBot({
  id: "assistant",
  name: "Assistant",
  newSession: () => "assistant",
});

const writePart: PartSpec = {
  id: "write",
  info: { name: "Write a CV" },
  stages: [
    {
      name: "WriteCv",
      bot: writer,
      message: "Write a CV.",
      info: { doing: "is writing a CV" },
    },
    Compile,
    Commit,
  ],
};

const reviewPart: PartSpec = {
  id: "review",
  stages: [{ name: "Review", bot: reviewer, message: "Review it." }],
};

const polishPart: PartSpec = {
  id: "polish",
  stages: [{ name: "Polish", bot: writer, message: "Polish the CV." }],
};

const write = defineWorkflow({
  id: "write",
  info: { name: "Write a CV" },
  parts: [writePart],
});

const review = defineWorkflow({ id: "review", parts: [reviewPart] });

const job = defineWorkflow({
  id: "job",
  input: JobRef,
  supervisor: assistant,
  parts: [writePart, reviewPart],
});

const prepared = defineWorkflow({
  id: "prepared",
  input: JobRef,
  parts: [{ id: "prepare", stages: [Compile] }, writePart, reviewPart],
});

const compileOnly = defineWorkflow({
  id: "compile",
  input: JobRef,
  parts: [{ id: "compile", stages: [Compile] }],
});

const build = defineWorkflow({
  id: "build",
  input: JobRef,
  parts: [{ id: "build", stages: [Compile, Commit] }],
});

const twice = defineWorkflow({
  id: "twice",
  input: JobRef,
  parts: [polishPart, writePart],
});

type Script = (
  step: TestStep,
) => Record<string, unknown> | Promise<Record<string, unknown>>;

const pending = () => new Promise<never>(() => {});

let compile: (stepId: string) => Promise<void> = async () => {};
let sessions: TestStep[] = [];
let session: Script = pending;
let cli: Script = () => ({});

setupApp(
  {
    api: local({ db: "postgres://unused" }),
    events: { Committed },
    commands: { Compile, Commit, StartJob },
    handlers: [
      ...channelHandlers,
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
        handler: async ({ payload: { jobNum, cwd } }) => {
          await job.start({
            key: String(jobNum),
            title: `Job #${jobNum}`,
            input: { jobNum },
            ...(cwd === undefined ? {} : { cwd }),
          });
        },
      }),
    ],
    bots: [writer, reviewer, assistant],
    workflows: [job, prepared, compileOnly, write, build, twice, review],
  },
  { beforeEach, afterEach },
);

beforeEach(() => {
  compile = async () => {};
  sessions = [];
  session = pending;
  cli = () => ({});
  steps((step) => {
    if (step.handler !== RunStageSession.name) {
      return cli(step);
    }
    sessions.push(step);
    return session(step);
  });
});

const runOf = (key = "1", workflow = "job") =>
  latestRun(app().state(workflowProjection), { workflow, key });

const nth = (n: number) =>
  vi.waitFor(() => sessions[n - 1] ?? expect.fail(`no session ${n} yet`));

const finish = (step: TestStep, message?: string) =>
  dispatch(FinishStage, message === undefined ? {} : { message }, {
    runId: step.runId,
  });

const finishing: Script = async (step) => {
  await app().send(FinishStage.create({ message: "It is done." }), {
    runId: step.runId,
  });
  return await pending();
};

const told = () =>
  app().log.flatMap((entry) =>
    ChannelSystemMessagePosted.is(entry) ? [entry.payload] : [],
  );

const stageSessions = () =>
  app().log.flatMap((entry) =>
    RunStageSession.is(entry) ? [{ id: entry.id, ...entry.payload }] : [],
  );

const tagsOf = (runId: string) =>
  app().log.flatMap((entry) =>
    RunStarted.is(entry) && entry.payload.runId === runId
      ? [entry.payload.tags]
      : [],
  )[0];

const prompt = (...parts: string[]) =>
  [
    ...parts,
    "Call `finishStage` once the work of this stage is finished. If you cannot go on, do not call it: end your turn with what you need.",
  ].join("\n\n");

test("lists the stages of its parts in order, each with the id of its part", () => {
  expect(
    prepared.stages.map(({ kind, part, name }) => ({ kind, part, name })),
  ).toEqual([
    { kind: "command", part: "prepare", name: "Compile" },
    { kind: "bot", part: "write", name: "WriteCv" },
    { kind: "command", part: "write", name: "Compile" },
    { kind: "command", part: "write", name: "Commit" },
    { kind: "bot", part: "review", name: "Review" },
  ]);
});

test("describes a workflow, its supervisor, its parts and their stages with the info each was given", () => {
  expect(describeWorkflow(job)).toEqual({
    id: "job",
    needsInput: true,
    supervisor: "assistant",
    parts: [
      {
        id: "write",
        info: { name: "Write a CV" },
        stages: [
          {
            stage: "WriteCv",
            bot: "writer",
            info: { doing: "is writing a CV" },
          },
          { stage: "Compile" },
          { stage: "Commit" },
        ],
      },
      { id: "review", stages: [{ stage: "Review", bot: "reviewer" }] },
    ],
  });
});

test("lists the workflows of the config as their descriptions", async () => {
  const { workflows } = (await dispatch(ListWorkflows, {})) as {
    workflows: unknown[];
  };

  expect(workflows).toEqual(
    [job, prepared, compileOnly, write, build, twice, review].map(
      describeWorkflow,
    ),
  );
});

test("refuses a workflow with no parts, a part with no stages, and a part or a stage listed twice", () => {
  expect(() => defineWorkflow({ id: "empty", parts: [] })).toThrow(
    'Workflow "empty" has no parts.',
  );
  expect(() =>
    defineWorkflow({ id: "hollow", parts: [{ id: "none", stages: [] }] }),
  ).toThrow('Part "none" of workflow "hollow" has no stages.');
  expect(() =>
    defineWorkflow({ id: "parts-twice", parts: [writePart, writePart] }),
  ).toThrow('Workflow "parts-twice" lists part "write" twice.');
  expect(() =>
    defineWorkflow({
      id: "stages-twice",
      parts: [{ id: "build", stages: [Compile, Compile] }],
    }),
  ).toThrow(
    'Part "build" of workflow "stages-twice" lists stage "Compile" twice.',
  );
});

test("starts a run with its directory and the workflow's supervisor, and answers with the run's id alone", async () => {
  const started = await dispatch(StartWorkflow, {
    workflow: "job",
    key: "7",
    title: "Job #7: Writer at Acme",
    cwd: "/work/job-7",
    input: { jobNum: 7 },
  });

  expect(started).toEqual({ workflowRunId: expect.any(String) });
  expectEvents(WorkflowStarted, [
    {
      workflowRunId: started.workflowRunId,
      key: "7",
      title: "Job #7: Writer at Acme",
      workflow: "job",
      input: { jobNum: 7 },
      cwd: "/work/job-7",
      supervisor: "assistant",
    },
  ]);
  expect(runOf("7")).toMatchObject({
    workflowRunId: started.workflowRunId,
    key: "7",
    title: "Job #7: Writer at Acme",
    cwd: "/work/job-7",
    supervisor: "assistant",
    sessions: {},
  });
  expect((await nth(1)).cwd).toBe("/work/job-7");
});

test("a run without a title, a key or a supervisor is named after its workflow and keyed by its own id", async () => {
  const { workflowRunId } = await dispatch(StartWorkflow, {
    workflow: "write",
    input: { jobNum: 1 },
  });

  const run = runOf(workflowRunId, "write");
  expect(run).toMatchObject({ key: workflowRunId, title: "Write a CV" });
  expect(run?.supervisor).toBeUndefined();
  expect(run?.cwd).toBeUndefined();
});

test("runs a bot stage and two command stages in order, then the next part, and ends as succeeded", async () => {
  await dispatch(StartJob, { jobNum: 1 });

  expectEvents(WorkflowStarted, [
    {
      key: "1",
      title: "Job #1",
      workflow: "job",
      stages: [
        { part: "write", stage: "WriteCv", bot: "writer" },
        { part: "write", stage: "Compile" },
        { part: "write", stage: "Commit" },
        { part: "review", stage: "Review", bot: "reviewer" },
      ],
      input: { jobNum: 1 },
    },
  ]);
  const writes = await nth(1);
  const { workflowRunId } = runOf()!;
  expect(stageSessions()).toEqual([
    {
      id: expect.any(String),
      workflowRunId,
      part: "write",
      stage: "WriteCv",
    },
  ]);
  expectEvents(StageStarted, [
    {
      workflowRunId,
      part: "write",
      stage: "WriteCv",
      stepId: stageSessions()[0]?.id,
      bot: "writer",
    },
  ]);
  expectEvents(StageEnded, []);

  await finish(writes, "cv.typ is written");
  const reviews = await nth(2);
  expectEvents(StageStarted, [
    { stage: "WriteCv" },
    { part: "write", stage: "Compile" },
    { part: "write", stage: "Commit" },
    {
      part: "review",
      stage: "Review",
      stepId: stageSessions()[1]?.id,
      bot: "reviewer",
    },
  ]);
  await finish(reviews);

  expectEvents(StageEnded, [
    { stage: "WriteCv", status: "succeeded", message: "cv.typ is written" },
    { stage: "Compile", status: "succeeded" },
    { stage: "Commit", status: "succeeded" },
    { stage: "Review", status: "succeeded" },
  ]);
  expectEvents(WorkflowEnded, [{ workflow: "job", status: "succeeded" }]);
  expectEvents(Committed, [{ jobNum: 1 }]);
  expect(told()).toEqual([]);
  const stepIds = app().log.flatMap((entry) =>
    StageStarted.is(entry) ? [entry.payload.stepId] : [],
  );
  expect(runOf()).toMatchObject({
    workflow: "job",
    status: "succeeded",
    done: ["write", "review"],
    steps: [
      {
        stepId: stepIds[0],
        stage: "WriteCv",
        status: "succeeded",
        bot: "writer",
        runId: writes.runId,
        message: "cv.typ is written",
      },
      { stepId: stepIds[1], stage: "Compile", status: "succeeded" },
      { stepId: stepIds[2], stage: "Commit", status: "succeeded" },
      {
        stepId: stepIds[3],
        stage: "Review",
        status: "succeeded",
        bot: "reviewer",
        runId: reviews.runId,
      },
    ],
    sessions: {
      writer: { id: writes.runId, runId: writes.runId },
      reviewer: { id: reviews.runId, runId: reviews.runId },
    },
  });
  expect(runOf()?.steps[0]?.finishing).toBeUndefined();
});

test("the session of a bot stage is a step of the bot's command, given its instructions, the run, the stage's message and how to finish", async () => {
  await dispatch(StartJob, { jobNum: 1 });

  const step = await nth(1);
  const asked = prompt(
    "You write CVs.",
    'You work on the stage "Write cv" of the workflow run "Job #1".',
    'The input of the run: {"jobNum":1}',
    "Write a CV.",
  );
  expect(step).toMatchObject({
    commandId: stageSessions()[0]?.id,
    handler: RunStageSession.name,
    command: `writer --session-id ${step.runId}\n${asked}`,
  });
  expect(step.cwd).toBeUndefined();
  const tags = {
    stepId: stageSessions()[0]?.id,
    workflowRunId: runOf()?.workflowRunId,
    bot: "writer",
    session: { id: step.runId, prompt: asked },
  };
  expect(step.tags).toEqual(tags);
  expect(tagsOf(step.runId)).toMatchObject(tags);
});

test("a run without input leaves the input out of the prompt, and a bot without instructions starts with the stage", async () => {
  await dispatch(StartWorkflow, { workflow: "review" });

  const step = await nth(1);
  expect(step.command).toBe("reviewer");
  expect(tagsOf(step.runId)).toMatchObject({
    session: {
      prompt: prompt(
        'You work on the stage "Review" of the workflow run "review".',
        "Review it.",
      ),
    },
  });
});

test("a stage session works in the directory of its run, or else in its bot's", async () => {
  await dispatch(StartWorkflow, { workflow: "review", key: "1" });
  await dispatch(StartWorkflow, {
    workflow: "review",
    key: "2",
    cwd: "/work/2",
  });

  expect((await nth(1)).cwd).toBe("/bots/reviewer");
  expect((await nth(2)).cwd).toBe("/work/2");
});

test("a later stage of the same bot resumes its session, without the bot's instructions", async () => {
  await dispatch(StartWorkflow, {
    workflow: "twice",
    key: "1",
    title: "Job #1",
    input: { jobNum: 1 },
  });
  const first = await nth(1);
  await finish(first);

  const second = await nth(2);
  const asked = prompt(
    'You work on the stage "Write cv" of the workflow run "Job #1".',
    'The input of the run: {"jobNum":1}',
    "Write a CV.",
  );
  expect(second.command).toBe(`writer --resume ${first.runId}\n${asked}`);
  expect(tagsOf(second.runId)).toMatchObject({
    session: { id: first.runId, prompt: asked },
  });
  expect(runOf("1", "twice")?.sessions).toEqual({
    writer: { id: first.runId, runId: second.runId },
  });
});

test("the next run for a key resumes the sessions of the last one, with no part done yet", async () => {
  const start = { workflow: "write", key: "1", input: { jobNum: 1 } };
  session = finishing;
  await dispatch(StartWorkflow, start);
  const first = runOf("1", "write")!;
  expect(first).toMatchObject({ status: "succeeded", done: ["write"] });
  const [wrote] = sessions;

  session = pending;
  await dispatch(StartWorkflow, start);

  const writes = await nth(2);
  const run = runOf("1", "write");
  expect(writes.command).toContain(`writer --resume ${wrote?.runId}\n`);
  expect(run).toMatchObject({
    status: "running",
    done: [],
    sessions: { writer: { id: wrote?.runId, runId: writes.runId } },
    steps: [{ stage: "WriteCv", status: "running" }],
  });
  expect(run?.steps).toHaveLength(1);
  expect(run?.workflowRunId).not.toBe(first.workflowRunId);
  expect(Object.keys(app().state(workflowProjection))).toEqual([
    run?.workflowRunId,
  ]);
});

test("a failed command stage ends the workflow as failed, starts no later stage and tells the supervisor why", async () => {
  session = finishing;
  compile = async () => {
    throw new Error("cv.typ:3: unknown variable");
  };

  await dispatch(StartJob, { jobNum: 1 });

  expectEvents(StageEnded, [
    { stage: "WriteCv", status: "succeeded" },
    {
      stage: "Compile",
      status: "failed",
      reason: "cv.typ:3: unknown variable",
    },
  ]);
  expectEvents(WorkflowEnded, [{ workflow: "job", status: "failed" }]);
  expectEvents(StageStarted, [{ stage: "WriteCv" }, { stage: "Compile" }]);
  expectEvents(Committed, []);
  const run = runOf()!;
  expect(run).toMatchObject({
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
  });
  expect(attentionOf(run)).toEqual({
    kind: "failed",
    stepId: run.steps[1]?.stepId,
  });
  const direct = app().log.flatMap((entry) =>
    ChannelOpened.is(entry) && entry.payload.direct === true
      ? [entry.payload]
      : [],
  );
  expect(direct).toMatchObject([{ bots: [{ bot: "assistant" }] }]);
  expect(told()).toEqual([
    {
      channelId: direct[0]?.channelId,
      messageId: expect.any(String),
      content: [
        `Stage "Compile" of the workflow run "Job #1" (\`${run.workflowRunId}\`) failed:`,
        "cv.typ:3: unknown variable",
      ].join("\n\n"),
      mentions: ["assistant"],
      data: {
        workflowRunId: run.workflowRunId,
        workflow: "job",
        key: "1",
        stage: "Compile",
        stepId: run.steps[1]?.stepId,
        status: "failed",
      },
    },
  ]);
});

test("a command stage whose handler returns at once still ends", async () => {
  await dispatch(StartWorkflow, {
    workflow: "compile",
    input: { jobNum: 1 },
  });

  expectEvents(StageEnded, [{ stage: "Compile", status: "succeeded" }]);
  expectEvents(WorkflowEnded, [{ workflow: "compile", status: "succeeded" }]);
});

const startJob = (from: { part: string; stage: string }) => ({
  workflow: "job",
  key: "1",
  title: "Job #1",
  input: { jobNum: 1 },
  from,
});

const failingCompile = async () => {
  throw new Error("cv.typ:3: unknown variable");
};

test("a run that starts from a stage runs it and the stages after it, and keeps the parts before it as done", async () => {
  session = finishing;
  compile = failingCompile;
  await dispatch(StartJob, { jobNum: 1 });
  await expect.poll(() => runOf()?.status).toBe("failed");

  compile = async () => {};
  session = pending;
  await dispatch(StartWorkflow, startJob({ part: "write", stage: "Compile" }));

  await nth(2);
  expectEvents(WorkflowStarted, [
    {},
    {
      stages: [
        { part: "write", stage: "Compile" },
        { part: "write", stage: "Commit" },
        { part: "review", stage: "Review", bot: "reviewer" },
      ],
    },
  ]);
  expect(runOf()).toMatchObject({
    status: "running",
    done: ["write"],
    steps: [
      { stage: "Compile", status: "succeeded" },
      { stage: "Commit", status: "succeeded" },
      { stage: "Review", status: "running" },
    ],
  });
  expect(stageSessions().map(({ stage }) => stage)).toEqual([
    "WriteCv",
    "Review",
  ]);

  await dispatch(StopWorkflow, { workflowRunId: runOf()!.workflowRunId });
  await dispatch(StartWorkflow, startJob({ part: "review", stage: "Review" }));

  await nth(3);
  expect(runOf()).toMatchObject({
    status: "running",
    done: ["write"],
    steps: [{ stage: "Review", status: "running" }],
  });
});

test("refuses to start from a stage the workflow lacks, or from one after a stage that has not succeeded for the key", async () => {
  await expectRejected(
    StartWorkflow,
    startJob({ part: "write", stage: "Publish" }),
    'Workflow "job" has no stage "Publish" in part "write".',
  );
  await expectRejected(
    StartWorkflow,
    startJob({ part: "write", stage: "Compile" }),
    '"Job #1" cannot start from stage "Compile": stage "WriteCv" before it has not succeeded.',
  );
  session = finishing;
  compile = failingCompile;
  await dispatch(StartJob, { jobNum: 1 });
  await expect.poll(() => runOf()?.status).toBe("failed");
  await dispatch(StartWorkflow, startJob({ part: "write", stage: "Compile" }));
  await expect.poll(() => runOf()?.steps[0]?.status).toBe("failed");

  await expectRejected(
    StartWorkflow,
    startJob({ part: "write", stage: "Commit" }),
    '"Job #1" cannot start from stage "Commit": stage "Compile" before it has not succeeded.',
  );
  expectEvents(WorkflowStarted, [{}, {}]);
});

test("refuses a run while one with the same key is running", async () => {
  await dispatch(StartJob, { jobNum: 1 });

  await expectRejected(
    StartWorkflow,
    { workflow: "job", key: "1", title: "Job #1", input: { jobNum: 1 } },
    '"Job #1" is still running.',
  );
  await dispatch(StartJob, { jobNum: 2 });
  expect(runOf("2")).toMatchObject({ status: "running" });
});

test("refuses an unknown workflow and an input the workflow or a stage command refuses, before the run starts", async () => {
  await expectRejected(
    StartWorkflow,
    { workflow: "missing" },
    'The config lists no workflow "missing" in `workflows`.',
  );
  await expectRejected(
    StartWorkflow,
    { workflow: "job", input: { jobNum: "one" } },
    /^Workflow "job" refuses the input/,
  );
  await expectRejected(
    StartWorkflow,
    { workflow: "write", input: {} },
    /^Stage "Compile" refuses the input/,
  );
  expectEvents(WorkflowStarted, []);
});

test("each run without a key is a run of its own", async () => {
  const first = await dispatch(StartWorkflow, {
    workflow: "compile",
    input: { jobNum: 1 },
  });
  const second = await dispatch(StartWorkflow, {
    workflow: "compile",
    input: { jobNum: 1 },
  });

  expect(second.workflowRunId).not.toBe(first.workflowRunId);
  expect(runOf(first.workflowRunId, "compile")).toMatchObject({
    key: first.workflowRunId,
    status: "succeeded",
  });
  expect(runOf(second.workflowRunId, "compile")).toMatchObject({
    key: second.workflowRunId,
    status: "succeeded",
  });
});

const ASKED = "Which template should I use?";

test("a turn that ends without finishing leaves the stage waiting with what the bot said, and tells the supervisor", async () => {
  await dispatch(StartJob, { jobNum: 1 });
  const step = await nth(1);

  await endTurn(step.runId, ASKED);

  expectEvents(StageEnded, []);
  const run = runOf()!;
  expect(run).toMatchObject({
    status: "running",
    steps: [
      { stage: "WriteCv", status: "running", waiting: true, question: ASKED },
    ],
  });
  const [{ stepId } = { stepId: "" }] = run.steps;
  expect(attentionOf(run)).toEqual({
    kind: "question",
    stepId,
    message: ASKED,
  });
  expect(told()).toMatchObject([
    {
      content: [
        `Stage "Write cv" of the workflow run "Job #1" (\`${run.workflowRunId}\`) ended its turn without finishing:`,
        ASKED,
        "Answer it with `answerStage`, or ask the user here for what you need.",
      ].join("\n\n"),
      mentions: ["assistant"],
      data: {
        workflowRunId: run.workflowRunId,
        workflow: "job",
        key: "1",
        stage: "WriteCv",
        stepId,
        status: "asked",
      },
    },
  ]);
});

test("a turn that ends with nothing said still waits, and the supervisor hears that", async () => {
  await dispatch(StartJob, { jobNum: 1 });
  const step = await nth(1);

  await endTurn(step.runId);

  expect(runOf()?.steps[0]).toMatchObject({ waiting: true });
  expect(runOf()?.steps[0]?.question).toBeUndefined();
  expect(attentionOf(runOf())).toEqual({
    kind: "question",
    stepId: runOf()?.steps[0]?.stepId,
  });
  expect(told()[0]?.content).toContain("\n\nIt said nothing.\n\n");
});

test("a workflow without a supervisor waits and tells nobody", async () => {
  const { workflowRunId } = await dispatch(StartWorkflow, {
    workflow: "write",
    input: { jobNum: 1 },
  });
  const step = await nth(1);

  await endTurn(step.runId, ASKED);

  expect(runOf(workflowRunId, "write")?.steps[0]).toMatchObject({
    waiting: true,
    question: ASKED,
  });
  expect(told()).toEqual([]);
});

test("a turn that starts in the stage's session stops the stage waiting", async () => {
  await dispatch(StartJob, { jobNum: 1 });
  const step = await nth(1);
  await endTurn(step.runId, ASKED);

  await emit(SessionTurnStarted, { runId: step.runId, sessionId: step.runId });

  const [waited] = runOf()!.steps;
  expect(waited).toMatchObject({ status: "running", runId: step.runId });
  expect(waited?.waiting).toBeUndefined();
  expect(waited?.question).toBeUndefined();
  expect(attentionOf(runOf())).toBeUndefined();

  await finish(step, "cv.typ is written");
  expectEvents(StageEnded, [
    { stage: "WriteCv", status: "succeeded" },
    { stage: "Compile" },
    { stage: "Commit" },
  ]);
});

test("the turn end of a session that finished its stage leaves nothing waiting", async () => {
  await dispatch(StartJob, { jobNum: 1 });
  const step = await nth(1);
  await finish(step);
  await nth(2);

  await endTurn(step.runId, "Done.");

  expect(runOf()?.steps.map(({ waiting }) => waiting)).toEqual([
    undefined,
    undefined,
    undefined,
    undefined,
  ]);
  expect(told()).toEqual([]);
});

test("a stage whose session finished it does not wait when the turn ends before the stage does", () => {
  const log = testLog();
  const entries = [
    log(
      WorkflowStarted.create({
        workflowRunId: "run",
        key: "1",
        title: "Job #1",
        workflow: "review",
        stages: [{ part: "review", stage: "Review", bot: "reviewer" }],
        input: {},
      }),
    ),
    log(
      StageStarted.create({
        workflowRunId: "run",
        part: "review",
        stage: "Review",
        stepId: "step",
        bot: "reviewer",
      }),
    ),
    log(
      RunStarted.create({
        runId: "session",
        runType: "step",
        tags: { stepId: "step", bot: "reviewer", session: { id: "session" } },
      }),
    ),
    log(
      SessionTurnEnded.create({
        runId: "session",
        sessionId: "session",
        message: ASKED,
      }),
    ),
    log(FinishStage.create({ message: "It reads well." }), {
      runId: "session",
    }),
    log(
      SessionTurnEnded.create({
        runId: "session",
        sessionId: "session",
        message: "Done.",
      }),
    ),
  ];

  const waiting = entries.slice(0, 4).reduce<WorkflowRuns>(foldWorkflows, {});
  expect(waiting["run"]?.steps[0]).toMatchObject({
    waiting: true,
    question: ASKED,
  });
  const [step] = entries.reduce<WorkflowRuns>(foldWorkflows, {})["run"]!.steps;
  expect(step).toMatchObject({ status: "running", finishing: true });
  expect(step?.waiting).toBeUndefined();
  expect(step?.question).toBeUndefined();
});

test("refuses to finish a stage from a run that works on none", async () => {
  await dispatch(StartJob, { jobNum: 1 });
  await nth(1);

  await expectRejected(
    FinishStage,
    { message: "done" },
    "This session works on no stage of a workflow.",
  );
  expectEvents(StageEnded, []);
});

test("refuses an answer for a run with no bot stage running, or for a stage that does not wait", async () => {
  await expectRejected(
    AnswerStage,
    { workflowRunId: "no-such-run", message: "the classic one" },
    'Workflow run "no-such-run" runs no bot stage to answer.',
  );
  await dispatch(StartJob, { jobNum: 1 });
  await nth(1);

  await expectRejected(
    AnswerStage,
    { workflowRunId: runOf()!.workflowRunId, message: "the classic one" },
    'Stage "Write cv" does not wait for an answer.',
  );
  expectEvents(StageAnswered, []);
});

test("an answer resumes the waiting stage's session with it, in a new run of the same step, which finishes the stage", async () => {
  await dispatch(StartJob, { jobNum: 1 });
  const asking = await nth(1);
  await endTurn(asking.runId, ASKED);
  const { workflowRunId, steps: waiting } = runOf()!;
  const stepId = waiting[0]?.stepId;

  await dispatch(AnswerStage, { workflowRunId, message: "The classic one." });

  expectEvents(StageAnswered, [
    {
      workflowRunId,
      stepId,
      runId: asking.runId,
      message: "The classic one.",
    },
  ]);
  const answered = await nth(2);
  expect(answered).toMatchObject({
    commandId: stepId,
    command: `writer --resume ${asking.runId}\nThe classic one.`,
  });
  expect(tagsOf(answered.runId)).toMatchObject({
    stepId,
    workflowRunId,
    bot: "writer",
    session: { id: asking.runId, prompt: "The classic one." },
  });
  const [step] = runOf()!.steps;
  expect(step).toMatchObject({ status: "running", runId: answered.runId });
  expect(step?.waiting).toBeUndefined();
  expect(step?.question).toBeUndefined();
  expect(runOf()?.sessions).toEqual({
    writer: { id: asking.runId, runId: answered.runId },
  });
  expectEvents(StageStarted, [{ stage: "WriteCv" }]);

  await finish(answered, "cv.typ is written");

  expectEvents(StageEnded, [
    {
      stage: "WriteCv",
      stepId,
      status: "succeeded",
      message: "cv.typ is written",
    },
    { stage: "Compile" },
    { stage: "Commit" },
  ]);
});

test("a session that asks again after an answer waits again and tells the supervisor again", async () => {
  await dispatch(StartJob, { jobNum: 1 });
  const asking = await nth(1);
  await endTurn(asking.runId, ASKED);
  await dispatch(AnswerStage, {
    workflowRunId: runOf()!.workflowRunId,
    message: "The classic one.",
  });
  const answered = await nth(2);

  await endTurn(answered.runId, "With a photo?");

  expect(runOf()?.steps[0]).toMatchObject({
    waiting: true,
    question: "With a photo?",
  });
  expect(told().map(({ data }) => data?.["status"])).toEqual([
    "asked",
    "asked",
  ]);
});

const stageSessionEnds = () =>
  app().log.flatMap((entry) =>
    (CommandHandled.is(entry) || CommandFailed.is(entry)) &&
    entry.payload.command === RunStageSession.name
      ? [entry.type]
      : [],
  );

test("a session that exits without finishing fails its stage and the workflow, and tells the supervisor", async () => {
  session = () => ({ exitCode: 1 });

  await dispatch(StartJob, { jobNum: 1 });

  await expect.poll(() => runOf()?.status).toBe("failed");
  const reason = "The session exited with code 1 without finishing the stage.";
  expectEvents(StageEnded, [{ stage: "WriteCv", status: "failed", reason }]);
  expectEvents(WorkflowEnded, [{ workflow: "job", status: "failed" }]);
  expectEvents(StageStarted, [{ stage: "WriteCv" }]);
  const run = runOf()!;
  expect(run.steps[0]).toMatchObject({ status: "failed", output: reason });
  expect(run.stopped).toBeUndefined();
  expect(attentionOf(run)).toEqual({
    kind: "failed",
    stepId: run.steps[0]?.stepId,
  });
  expect(told()).toMatchObject([
    {
      content: [
        `Stage "Write cv" of the workflow run "Job #1" (\`${run.workflowRunId}\`) failed:`,
        reason,
      ].join("\n\n"),
      mentions: ["assistant"],
      data: { stage: "WriteCv", status: "failed" },
    },
  ]);
});

test("a session whose step cannot run fails its stage with the step's reason", async () => {
  session = () => {
    throw new Error("spawn writer ENOENT");
  };

  await dispatch(StartJob, { jobNum: 1 });

  await expect.poll(() => runOf()?.status).toBe("failed");
  expectEvents(StageEnded, [
    { stage: "WriteCv", status: "failed", reason: "spawn writer ENOENT" },
  ]);
});

test("after a failed bot stage, its key starts a workflow again in the same session", async () => {
  session = () => ({ exitCode: 1 });
  await dispatch(StartJob, { jobNum: 1 });
  await expect.poll(() => runOf()?.status).toBe("failed");
  const [failed] = sessions;

  session = pending;
  await dispatch(StartJob, { jobNum: 1 });

  const again = await nth(2);
  expect(again.command).toContain(`writer --resume ${failed?.runId}\n`);
  expect(runOf()).toMatchObject({
    status: "running",
    steps: [{ stage: "WriteCv", status: "running" }],
  });
});

test("needs someone when a stage fails, and not when the run is stopped", async () => {
  await dispatch(StartJob, { jobNum: 1 });
  await nth(1);

  await dispatch(StopWorkflow, { workflowRunId: runOf()!.workflowRunId });

  expect(runOf()).toMatchObject({ status: "failed", stopped: true });
  expect(attentionOf(runOf())).toBeUndefined();
  expect(attentionOf(undefined)).toBeUndefined();
});

test("a stop during a bot stage ends the stage and the workflow as stopped, ends the session's command quietly and tells nobody", async () => {
  await dispatch(StartJob, { jobNum: 1 });
  const step = await nth(1);
  await endTurn(step.runId, ASKED);
  const before = told().length;

  expect(
    await dispatch(StopWorkflow, { workflowRunId: runOf()!.workflowRunId }),
  ).toEqual({ stopped: true });

  expectEvents(StageEnded, [
    {
      stage: "WriteCv",
      status: "failed",
      stopped: true,
      reason: "The workflow was stopped.",
    },
  ]);
  expectEvents(WorkflowEnded, [{ status: "failed", stopped: true }]);
  await expect.poll(stageSessionEnds).toEqual([CommandHandled.name]);
  expect(runOf()).toMatchObject({
    status: "failed",
    stopped: true,
    steps: [{ stage: "WriteCv", status: "failed", stopped: true }],
  });
  expect(runOf()?.steps[0]?.waiting).toBeUndefined();
  expect(told()).toHaveLength(before);
  expectEvents(StageStarted, [{ stage: "WriteCv" }]);
});

test("a session that finishes after the stop ends no stage", async () => {
  await dispatch(StartJob, { jobNum: 1 });
  const step = await nth(1);
  await dispatch(StopWorkflow, { workflowRunId: runOf()!.workflowRunId });

  await finish(step, "cv.typ is written");

  expectEvents(StageEnded, [{ stage: "WriteCv", stopped: true }]);
  expectEvents(StageStarted, [{ stage: "WriteCv" }]);
  expectEvents(WorkflowEnded, [{ status: "failed", stopped: true }]);
});

test("a stop during a command stage kills its process, and the command failing afterwards ends no stage", async () => {
  session = finishing;
  cli = pending;
  compile = async (stepId) => {
    await ExecuteCliCommand.call({
      command: "typst compile cv.typ",
      tags: { stepId },
      throws: true,
    });
  };
  await dispatch(StartJob, { jobNum: 1 });
  const step = runOf()?.steps[1];
  expect(step).toMatchObject({ stage: "Compile", status: "running" });
  expect(step?.runId).toBeDefined();

  expect(
    await dispatch(StopWorkflow, { workflowRunId: runOf()!.workflowRunId }),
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
  expectEvents(StageEnded, [
    { stage: "WriteCv", status: "succeeded" },
    {
      stage: "Compile",
      status: "failed",
      stopped: true,
      reason: "The workflow was stopped.",
    },
  ]);
  expectEvents(WorkflowEnded, [{ status: "failed", stopped: true }]);
  expectEvents(Committed, []);
  expect(told()).toEqual([]);
});

test("a stop of a run that is not running answers that it stopped nothing and appends nothing", async () => {
  const before = app().log.length;

  expect(
    await dispatch(StopWorkflow, { workflowRunId: "no-such-run" }),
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

test("after a stop, the key starts a workflow again", async () => {
  await dispatch(StartJob, { jobNum: 1 });
  await nth(1);

  await dispatch(StopWorkflow, { workflowRunId: runOf()!.workflowRunId });

  expect(runOf()).toMatchObject({ status: "failed", stopped: true });
  await dispatch(StartJob, { jobNum: 1 });
  await nth(2);
  expect(runOf()).toMatchObject({
    status: "running",
    steps: [{ stage: "WriteCv", status: "running" }],
  });
});

test("a failed process of a command stage ends its stage through the command alone", async () => {
  session = finishing;
  cli = () => {
    throw new Error("typst crashed");
  };
  compile = async (stepId) => {
    await ExecuteCliCommand.call({
      command: "typst compile cv.typ",
      tags: { stepId },
      throws: true,
    });
  };

  await dispatch(StartJob, { jobNum: 1 });

  await expect.poll(() => runOf()?.status).toBe("failed");
  expect(
    app().log.some(
      (entry) =>
        RunFailed.is(entry) && entry.payload.runId === runOf()?.steps[1]?.runId,
    ),
  ).toBe(true);
  expectEvents(StageEnded, [
    { stage: "WriteCv", status: "succeeded" },
    { stage: "Compile", status: "failed" },
  ]);
});
