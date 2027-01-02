import { afterEach, beforeEach, expect, test } from "vite-plus/test";
import { z } from "zod";
import {
  testApp,
  type FakeBotSession,
  type TestApp,
} from "../../../testing/test-app.js";
import { defineBotTemplate } from "../../bots/definitions/bot-template.js";
import { channelHandlers } from "../../bots/handlers/chat-handlers.js";
import { chatProjection } from "../../bots/projections/chat-projection.js";
import { local } from "../../config/definitions/api.js";
import {
  AnswerStage,
  SendChannelMessage,
  SkipStage,
  StartWorkflow,
  StopWorkflow,
  WorkInThread,
} from "../../system/commands/stelis-commands.js";
import {
  BotCreated,
  ChannelOpened,
  ChannelSystemMessagePosted,
  RunFailed,
  RunStarted,
  StageEnded,
  Started,
  WorkflowEnded,
} from "../../system/events/stelis-events.js";
import { defineWorkflow } from "../definitions/workflow.js";
import { attentionOf, workflowProjection } from "../projections/workflows.js";

type Script = (session: FakeBotSession) => unknown;

const BOTS = ["lead", "scout", "critic"];
const scripts: Record<string, Script[]> = {};
const worked: FakeBotSession[] = [];

const play = (bot: string) => async (session: FakeBotSession) => {
  worked.push(session);
  await scripts[bot]?.shift()?.(session);
};

const input = z.object({ from: z.string(), forward: z.array(z.string()) });

const inThread = (
  name: string,
  bot: string,
  config?: Record<string, string>,
) => ({
  name,
  command: WorkInThread,
  payload: (
    { from, forward }: z.infer<typeof input>,
    { reports }: { reports: readonly { stage: string; message?: string }[] },
  ) => ({
    from,
    by: "lead",
    bot,
    name,
    forward,
    message: [
      `Do ${name}.`,
      ...reports.map(({ stage, message }) => `${stage}: ${message}`),
    ].join("\n"),
    ...(config === undefined ? {} : { config }),
  }),
});

const review = defineWorkflow({
  id: "review",
  input,
  supervisor: "lead",
  parts: [
    { id: "find", stages: [inThread("Find", "scout", { model: "small" })] },
    { id: "one", requires: ["find"], stages: [inThread("One", "critic")] },
    { id: "two", requires: ["find"], stages: [inThread("Two", "critic")] },
    {
      id: "report",
      requires: ["one", "two"],
      stages: [inThread("Report", "lead")],
    },
  ],
});

const config = {
  api: local({ db: "postgres://unused" }),
  events: {},
  commands: {},
  handlers: [...channelHandlers],
  workflows: [review],
  seedData: BOTS.map((id) =>
    BotCreated.create({ id, name: id, template: "plain", config: {} }),
  ),
  botTemplates: [
    defineBotTemplate({
      name: "plain",
      configurable: { model: z.enum(["big", "small"]).default("big") },
      newSession: (_, { model }) => `work --model ${model}`,
    }),
  ],
};

let app: TestApp;
let from: string;

beforeEach(async () => {
  worked.length = 0;
  for (const bot of BOTS) {
    scripts[bot] = [];
  }
  app = await testApp(config, {
    bots: Object.fromEntries(BOTS.map((bot) => [bot, play(bot)])),
  });
});

afterEach(async () => {
  await app.stop();
});

const reports =
  (content: string): Script =>
  (session) =>
    session.say(content, { done: true });

async function start() {
  let asked = "";
  scripts["lead"]!.unshift((session) => {
    from = session.channelId;
    asked = session.messages[0]!.messageId;
  });
  await app.send(
    SendChannelMessage.create({ bot: "lead", content: "Review main.tex." }),
  );
  await app.settled();
  worked.length = 0;
  await app.send(
    StartWorkflow.create({
      workflow: "review",
      title: "Review main.tex",
      input: { from, forward: [asked] },
    }),
  );
  await app.settled();
}

const run = () => Object.values(app.state(workflowProjection))[0]!;
const step = (stage: string) =>
  run().steps.find((each) => each.stage === stage)!;
const threads = () =>
  app.log.filter(ChannelOpened.is).filter(({ payload }) => payload.thread);
const said = (channelId: string) =>
  app.log
    .filter(ChannelSystemMessagePosted.is)
    .filter(({ payload }) => payload.channelId === channelId)
    .map(({ payload }) => payload.content);

test("each stage is a thread with its bot, which starts with the user's message and the reports of the stages before", async () => {
  scripts["scout"] = [reports("Ranked 14 papers.")];
  scripts["critic"] = [reports("Two flagged."), reports("Nothing to flag.")];
  scripts["lead"] = [reports("Wrote the report.")];

  await start();

  expect(run().status).toBe("succeeded");
  expect(
    threads().map(({ payload: { channelId, name, bots, thread } }) => ({
      name,
      bots,
      thread,
      isStep: channelId === step(name).stepId,
    })),
  ).toEqual(
    [
      { name: "Find", bot: "scout", config: { model: "small" } },
      { name: "One", bot: "critic" },
      { name: "Two", bot: "critic" },
      { name: "Report", bot: "lead" },
    ].map(({ name, ...work }) => ({
      name,
      bots: [
        { bot: work.bot, notify: "all" },
        ...(work.bot === "lead" ? [] : [{ bot: "lead", notify: "mentions" }]),
      ],
      thread: {
        from,
        by: "lead",
        step: { workflowRunId: run().workflowRunId, ...work },
      },
      isStep: true,
    })),
  );
  expect(worked.map(({ bot }) => bot)).toEqual([
    "scout",
    "critic",
    "critic",
    "lead",
  ]);
  const [find, , , report] = worked;
  expect(find!.prompt).toContain(
    "from:user (forwarded by lead) Review main.tex.",
  );
  expect(find!.prompt).toContain("a thread for one step of a workflow");
  expect(report!.messages.at(-1)!.content).toMatch(
    /^Do Report\.\nOne: .*\nTwo: .*$/,
  );
  expect(run().reports["report"]).toEqual([
    { part: "report", stage: "Report", message: "Wrote the report." },
  ]);
});

test("the bot works in the thread with the stage's settings in place of its own", async () => {
  scripts["scout"] = [reports("Ranked.")];

  await start();

  const commandOf = (bot: string) =>
    app.log
      .filter(RunStarted.is)
      .findLast(({ payload }) => payload.tags["bot"] === bot)!.payload.tags[
      "command"
    ];
  expect(commandOf("scout")).toBe("work --model small");
  expect(commandOf("critic")).toBe("work --model big");
});

test("the channel it was started from shows the run once, and no report of a stage reaches it", async () => {
  scripts["scout"] = [reports("Ranked.")];
  scripts["critic"] = [reports("One."), reports("Two.")];
  scripts["lead"] = [reports("Done.")];

  await start();

  expect(
    app
      .state(chatProjection)
      .chats[from]!.filter((entry) => entry.workflowRun ?? entry.thread)
      .map(({ workflowRun, thread }) => ({ workflowRun, thread })),
  ).toEqual([{ workflowRun: run().workflowRunId, thread: undefined }]);
  expect(said(from)).toEqual([]);
});

test("a bot that asks the user something makes the run wait, and the answer in the thread goes on with it", async () => {
  scripts["scout"] = [
    (session) => session.say("Which field is it?"),
    reports("Ranked."),
  ];

  await start();

  const { stepId } = step("Find");
  expect(attentionOf(run())).toEqual([
    { kind: "question", stepId, message: "Which field is it?" },
  ]);
  expect(said(from)).toEqual([]);

  await app.send(
    SendChannelMessage.create({ channelId: stepId, content: "Sleep." }),
  );
  await app.settled();

  expect(step("Find")).toMatchObject({
    status: "succeeded",
    message: "Ranked.",
  });
  expect(run().steps.map(({ stage }) => stage)).toEqual(["Find", "One", "Two"]);
});

const fails: Script = () => {
  throw new Error("out of memory");
};

test("a bot that stops before the work is done keeps the run waiting, and the supervisor starts it again", async () => {
  scripts["scout"] = [fails, reports("Ranked.")];

  await start();

  const { stepId } = step("Find");
  const { workflowRunId } = run();
  expect(run().status).toBe("running");
  expect(step("Find")).toMatchObject({
    waiting: true,
    trouble: "The session ended with exit code 1.",
  });
  expect(said(from)).toEqual([
    expect.stringContaining(
      'Stage "Find" of the workflow run "Review main.tex" stopped before the work was finished:',
    ),
  ]);
  expect(said(from)[0]).toContain(workflowRunId);
  expect(said(from)[0]).toContain(stepId);

  await app.send(
    AnswerStage.create({ workflowRunId, stepId, message: "Try it again." }),
  );
  await app.settled();

  expect(said(stepId)).toEqual(["Try it again."]);
  expect(step("Find").status).toBe("succeeded");
});

test("a run goes on without a stage that is skipped, and the next one is told", async () => {
  scripts["scout"] = [reports("Ranked.")];
  scripts["critic"] = [fails, reports("Nothing to flag.")];
  scripts["lead"] = [() => {}, reports("Wrote the report.")];

  await start();
  const missing = run().steps.find(({ waiting }) => waiting)!;
  await app.send(
    SkipStage.create({
      workflowRunId: run().workflowRunId,
      stepId: missing.stepId,
      message: "It ran out of memory twice.",
    }),
  );
  await app.settled();

  expect(
    app.log.filter(StageEnded.is).find(({ payload }) => payload.skipped)
      ?.payload,
  ).toMatchObject({ stepId: missing.stepId, status: "succeeded" });
  expect(worked.at(-1)!.messages.at(-1)!.content).toContain(
    `${missing.stage}: It ran out of memory twice.`,
  );
});

test("a stage whose bot is at work is not skipped", async () => {
  let finish = () => {};
  scripts["scout"] = [() => new Promise<void>((resolve) => (finish = resolve))];
  await start();

  const outcome = await app.send(
    SkipStage.create({
      workflowRunId: run().workflowRunId,
      stepId: step("Find").stepId,
    }),
  );

  expect(outcome).toMatchObject({
    reason: 'The work on stage "Find" has not stopped.',
  });
  finish();
});

test("a stop ends the run and its bots' sessions", async () => {
  scripts["scout"] = [() => new Promise(() => {})];
  await start();

  await app.send(StopWorkflow.create({ workflowRunId: run().workflowRunId }));
  await app.settled();

  expect(
    app.log.filter(WorkflowEnded.is).map(({ payload }) => payload),
  ).toMatchObject([{ status: "failed", stopped: true }]);
  expect(
    app.log.filter(RunFailed.is).map(({ payload }) => payload.data),
  ).toMatchObject([{ stopped: true }]);
  expect(said(from)).toEqual([]);
});

test("a run goes on by itself once the app is back, when it stopped while a bot was at work", async () => {
  scripts["scout"] = [() => new Promise(() => {}), reports("Ranked.")];
  await start();
  const { stepId, runId } = step("Find");
  await app.emit(
    RunFailed.create({ runId: runId!, data: { interrupted: true } }),
  );
  await app.settled();
  expect(step("Find").interrupted).toBe(true);
  expect(attentionOf(run())).toEqual([]);
  expect(said(from)).toEqual([]);

  await app.emit(Started.create({}));
  await app.settled();

  expect(said(stepId)).toEqual([
    "The app was closed while you worked on this. Go on from where you stopped.",
  ]);
});
