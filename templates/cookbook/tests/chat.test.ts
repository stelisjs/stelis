import { expect, test } from "vitest";
import { testLog } from "stelisjs/testing";
import {
  BOT_SESSION_TASK_TYPE,
  ChatOpened,
  ChatMessageReceived,
  ChatMessageSent,
  TaskDispatched,
  TaskFailed,
  WorkflowFailed,
  WorkflowSucceeded,
  type Envelope,
} from "stelisjs/react";
import { BOT, chat, templateChat, initialChat } from "../ui/cookbook/chat.ts";
import config from "../config.ts";
import { cookbookBot } from "../bots/bots.ts";
import { templateBot } from "../bots/template.ts";

test("replays recipe and pantry messages in one conversation, ignoring unrelated chats", () => {
  const log = testLog();
  const events = [
    log(ChatOpened.create({ bot: BOT, chatId: "c", channel: { kind: "api" } })),
    log(ChatMessageReceived.create({ chatId: "c", messageId: "m1", content: "Add eggs" })),
    log(ChatMessageSent.create({ chatId: "c", messageId: "m2", content: "Recipe saved." })),
    log(
      ChatMessageReceived.create({
        chatId: "c",
        messageId: "m3",
        content: "I have six eggs in the fridge",
      }),
    ),
    log(ChatOpened.create({ bot: "unrelated", chatId: "other", channel: { kind: "api" } })),
    log(
      ChatMessageSent.create({ chatId: "other", messageId: "other1", content: "Unrelated reply" }),
    ),
    log(TaskDispatched.create({ taskId: "run", taskType: BOT_SESSION_TASK_TYPE, input: {} }), {
      correlationId: "c",
    }),
    log(TaskFailed.create({ taskId: "run", data: { reason: "CLI unavailable" } }), {
      correlationId: "c",
    }),
  ];
  const result = events.reduce(chat, initialChat);
  expect(result.chatId).toBe("c");
  expect(result.entries.map((entry) => entry.text)).toEqual([
    "Add eggs",
    "Recipe saved.",
    "I have six eggs in the fridge",
    "",
  ]);
  expect(result.entries.at(-1)?.status).toBe("failed");
  expect(result.running).toEqual([]);
});

test("configures cookbook commands and reserves workflows for template steps", () => {
  expect(config.bots).toEqual([cookbookBot, templateBot]);
  expect(cookbookBot.name).toBe(BOT);
  expect(cookbookBot.mcpTools.map((tool) => tool.name)).toEqual([
    "WorkflowStatus",
    "ReadCookbook",
    "AddRecipe",
    "EditRecipe",
    "UpdatePantry",
    "ScanRecipe",
    "PictureIngredients",
  ]);
  for (const tool of cookbookBot.mcpTools) {
    expect(Object.values(config.commands)).toContain(tool);
    expect(config.handlers.some((handler) => handler.trigger === tool)).toBe(true);
  }
  expect(templateBot.mcpTools.map((tool) => tool.name)).toEqual([
    "WorkflowStatus",
    "changeTemplate",
  ]);
  expect(config.workflows.map((workflow) => workflow.name)).toEqual(["changeTemplate"]);
  expect(templateBot.mcpTools[0]).toBe(config.commands.WorkflowStatus);
  expect(templateBot.mcpTools[1]).toBe(config.workflows[0]);
});

test("restores each bot's first conversation and keeps messages and failures separate", () => {
  const log = testLog();
  const events = [
    log(ChatOpened.create({ bot: templateBot.name, chatId: "template", channel: { kind: "api" } })),
    log(ChatOpened.create({ bot: BOT, chatId: "book", channel: { kind: "api" } })),
    log(ChatOpened.create({ bot: templateBot.name, chatId: "other", channel: { kind: "api" } })),
    log(
      ChatMessageReceived.create({
        chatId: "template",
        messageId: "t",
        content: "Add recipe search",
      }),
    ),
    log(ChatMessageReceived.create({ chatId: "book", messageId: "b", content: "Add soup" })),
    log(ChatMessageReceived.create({ chatId: "other", messageId: "o", content: "Other request" })),
    log(
      WorkflowFailed.create({
        workflowId: "change",
        name: "changeTemplate",
        reason: "Typecheck failed",
      }),
      { correlationId: "template" },
    ),
  ];
  expect(events.reduce(chat, initialChat).entries.map((entry) => entry.text)).toEqual(["Add soup"]);
  const maintenance = events.reduce(templateChat, initialChat);
  expect(maintenance.chatId).toBe("template");
  expect(maintenance.entries.map((entry) => entry.text)).toEqual([
    "Add recipe search",
    "Typecheck failed",
  ]);
});

test("keeps the cookbook conversation when another API chat opens, including on replay", () => {
  const log = testLog();
  const events: Envelope[] = [
    log(ChatOpened.create({ bot: BOT, chatId: "book", channel: { kind: "api" } })),
    log(ChatMessageReceived.create({ chatId: "book", messageId: "request", content: "Add eggs" })),
    log(TaskDispatched.create({ taskId: "run", taskType: BOT_SESSION_TASK_TYPE, input: {} }), {
      correlationId: "book",
    }),
  ];
  const before = events.reduce(chat, initialChat);
  const opened = log(ChatOpened.create({ bot: BOT, chatId: "cli", channel: { kind: "api" } }));
  expect(chat(before, opened)).toBe(before);
  events.push(
    opened,
    log(ChatMessageSent.create({ chatId: "cli", messageId: "other", content: "Unrelated reply" })),
    log(ChatMessageSent.create({ chatId: "book", messageId: "reply", content: "Recipe saved" })),
    log(TaskFailed.create({ taskId: "run", data: { reason: "Stopped" } }), {
      correlationId: "book",
    }),
  );
  const result = events.reduce(chat, initialChat);
  expect(result.chatId).toBe("book");
  expect(result.entries.map((entry) => entry.text)).toEqual(["Add eggs", "Recipe saved", ""]);
  expect(result.running).toEqual([]);
});

test("shows pantry scan outcomes without losing the conversation", () => {
  const log = testLog();
  let state = chat(
    initialChat,
    log(ChatOpened.create({ bot: BOT, chatId: "c", channel: { kind: "api" } })),
  );
  state = chat(
    state,
    log(
      WorkflowSucceeded.create({ workflowId: "w1", name: "addRecipe", result: { recipeId: "r1" } }),
      { correlationId: "c" },
    ),
  );
  expect(state.entries.at(-1)?.status).toBe("saved");
  state = chat(
    state,
    log(
      WorkflowFailed.create({ workflowId: "w2", name: "scanRecipe", reason: "Recipe not found." }),
      { correlationId: "c" },
    ),
  );
  expect(state.entries.at(-1)).toMatchObject({ status: "toolFailed", text: "Recipe not found." });
  state = chat(
    state,
    log(
      WorkflowSucceeded.create({
        workflowId: "w3",
        name: "scanRecipe",
        result: { ingredientCount: 2, ingredients: [] },
      }),
      { correlationId: "c" },
    ),
  );
  expect(state.entries.at(-1)?.status).toBe("saved");
  expect(state.chatId).toBe("c");
});
