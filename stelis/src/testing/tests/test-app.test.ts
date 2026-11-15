import { afterEach, expect, test, vi } from "vite-plus/test";
import { z } from "zod";
import { command } from "../../core/events/command.js";
import { event } from "../../core/events/event.js";
import { defineBot } from "../../core/bots/bot.js";
import { defineHandler } from "../../core/runs/reaction.js";
import {
  ChatMessageSent,
  CreateChannel,
  RunStarted,
  RunSucceeded,
  SendChannelMessage,
  SendChatMessage,
} from "../../core/system/stelis-events.js";
import { testApp, type TestApp } from "../test-app.js";

const Plan = command("Plan", z.object({ topic: z.string() }));
const Ask = command("Ask", z.object({ question: z.string() }));
const Answer = command("Answer", z.object({ text: z.string() }));
const Finish = command("Finish", z.object({ runId: z.string(), plan: z.string() }));
const Planned = event("Planned", z.object({ plan: z.string() }));
const Answered = event("Answered", z.object({ text: z.string() }));

const config = {
  db: "postgres://unused",
  events: { Planned, Answered },
  mcp: { tools: [Answer] },
  commands: { Plan, Ask, Answer, Finish },
  handlers: [
    defineHandler({
      trigger: Plan,
      handler: async ({ payload }, { execute, emit }) => {
        const planned = await execute({
          command: `plan ${payload.topic}`,
          result: { plan: z.string() },
        });
        if (planned.status === "succeeded") {
          await emit(Planned.create({ plan: planned.plan }));
        }
      },
    }),
    defineHandler({
      trigger: Ask,
      handler: async ({ payload }, { sendCommand }) => {
        if (!payload.question) {
          throw new Error("Ask something.");
        }
        await sendCommand(SendChatMessage.create({ bot: "helper", content: payload.question }));
      },
    }),
    defineHandler({
      trigger: Answer,
      handler: async ({ payload }, { emit }) => {
        await emit(Answered.create(payload));
      },
    }),
    defineHandler({
      trigger: Finish,
      handler: async ({ payload }, { runs }) => {
        await runs.succeed(payload.runId, { plan: payload.plan });
      },
    }),
  ],
  bots: [defineBot({ id: "helper", name: "Helper", newSession: "helper", mcpTools: [Answer] })],
};

let app: TestApp;

afterEach(async () => {
  await app.stop();
});

const types = async () => (await app.events()).map((entry) => entry.type);

test("a handler step succeeds with what `steps` returns, or fails with what it throws", async () => {
  app = await testApp(config, {
    steps: ({ command }) => {
      if (command === "plan nothing") {
        throw new Error("nothing to plan");
      }
      return { plan: command };
    },
  });
  expect(await app.send(Plan.create({ topic: "lunch" }))).toMatchObject({ status: "done" });
  expect((await app.events()).find((entry) => Planned.is(entry))?.payload).toEqual({
    plan: "plan lunch",
  });
  expect(await app.send(Plan.create({ topic: "nothing" }))).toMatchObject({
    status: "failed",
    reason: expect.stringContaining("nothing to plan"),
  });
});

test("a handler completes another handler's step that is still running", async () => {
  app = await testApp(config, { steps: () => new Promise(() => {}) });
  const planning = app.send(Plan.create({ topic: "dinner" }));
  const runId = await vi.waitFor(async () => {
    for (const entry of await app.events()) {
      if (RunStarted.is(entry)) {
        return entry.payload.runId;
      }
    }
    throw new Error("No step has started.");
  });

  await app.send(Finish.create({ runId, plan: "soup" }));

  expect(await planning).toMatchObject({ status: "done" });
  expect((await app.events()).find((entry) => Planned.is(entry))?.payload).toEqual({
    plan: "soup",
  });
});

test("a chat message starts a bot session that runs until the test exits it", async () => {
  app = await testApp(config);
  expect(await app.send(Ask.create({ question: "" }))).toMatchObject({
    status: "rejected",
    reason: "Ask something.",
  });
  await app.send(Ask.create({ question: "why?" }));
  await app.settled();
  expect(app.sessions.specs.map((spec) => spec.command)).toEqual(["helper"]);
  expect(await types()).not.toContain("stelis.RunSucceeded");
  app.sessions.processes[0]!.exit(0);
  await app.settled();
  expect(await types()).toContain("stelis.RunSucceeded");
});

test("a fake bot answers with the bot's tools, as its session, and exits when done", async () => {
  app = await testApp(config, {
    bots: {
      helper: async (session) => {
        const [question] = session.messages;
        await session.tool(Answer, { text: `re: ${question!.content}` });
        await session.say("done");
      },
    },
  });
  await app.send(Ask.create({ question: "why?" }));
  await app.settled();
  const events = await app.events();
  const answer = events.find((entry) => Answer.is(entry))!;
  const session = events.find((entry) => entry.type === "stelis.RunStarted")!;
  expect(answer.runId).toBe(session.runId);
  expect(answer.origin).toBe("bot:helper");
  expect(events.find((entry) => Answered.is(entry))?.payload).toEqual({ text: "re: why?" });
  expect(await types()).toEqual(
    expect.arrayContaining(["stelis.ChatMessageSent", "stelis.RunSucceeded"]),
  );
});

test("a fake bot that throws fails its session", async () => {
  app = await testApp(config, {
    bots: {
      helper: () => {
        throw new Error("no answer");
      },
    },
  });
  await app.send(Ask.create({ question: "why?" }));
  await app.settled();
  expect(await types()).toContain("stelis.RunFailed");
});

test("every bot in a channel answers a channel message, with its own tools", async () => {
  app = await testApp(
    {
      ...config,
      bots: [...config.bots, defineBot({ id: "critic", name: "Critic", newSession: "critic" })],
    },
    {
      bots: {
        helper: async (session) => {
          await session.tool(Answer, { text: `re: ${session.messages[0]!.content}` });
          await session.say("answered");
        },
        critic: async (session) => {
          await session.say(`hmm, ${session.messages[0]!.content}`);
        },
      },
    },
  );
  const created = await app.send(
    CreateChannel.create({ name: "room", bots: ["helper", "critic"] }),
  );
  const { channelId } = created.result as { channelId: string };
  expect(await app.send(SendChannelMessage.create({ channelId, content: "why?" }))).toMatchObject({
    status: "done",
  });
  await app.settled();
  const events = await app.events();
  expect(events.find((entry) => Answered.is(entry))?.payload).toEqual({ text: "re: why?" });
  const replies = events
    .filter((entry) => ChatMessageSent.is(entry))
    .map((entry) => [entry.payload.bot, entry.payload.content]);
  expect(replies).toEqual(
    expect.arrayContaining([
      ["helper", "answered"],
      ["critic", "hmm, why?"],
    ]),
  );
  expect(events.filter((entry) => RunSucceeded.is(entry))).toHaveLength(2);
});
