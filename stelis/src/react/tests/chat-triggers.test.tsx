// @vitest-environment happy-dom

import { chatRoot, clickMenuItem, control, menuAction, pick, popup } from "./chat-test-root.js";
import { Storage } from "happy-dom";
import { act } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { MockEventSource, envelope } from "../../../test/helpers/mock-event-source.js";
import {
  click,
  mount,
  settle,
  type as typeInput,
  type Mounted,
} from "../../../test/helpers/react.js";
import { Chat, StelisProvider } from "../index.js";

let mounted: Mounted | undefined;
beforeEach(() => {
  MockEventSource.install();
  vi.stubGlobal("localStorage", new Storage());
});
afterEach(async () => {
  await mounted?.unmount();
  mounted = undefined;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

const plain = {
  name: "plain",
  newSessionPrompt: "Help",
  reopenedSessionPrompt: "Continue",
  reopens: false,
  configurable: { type: "object", properties: { instructions: { type: "string" } } },
};
const registry = {
  events: [
    {
      name: "RecipeAdded",
      schema: { type: "object", properties: { title: { type: "string" } } },
    },
    {
      name: "stelis.ChatMessageSent",
      schema: {
        type: "object",
        properties: { chatId: { type: "string" }, bot: { type: "string" }, content: {} },
      },
    },
  ],
  commands: [
    {
      name: "stelis.SendBotReply",
      schema: { type: "object", required: ["chatId", "runId", "content"], properties: {} },
    },
    {
      name: "AddRecipe",
      schema: { type: "object", required: ["title"], properties: { title: {} } },
    },
    {
      name: "ScaleRecipe",
      schema: {
        type: "object",
        required: ["factor"],
        properties: { factor: { type: "number" } },
      },
    },
    {
      name: "stelis.SendChatMessage",
      schema: {
        type: "object",
        required: ["bot", "content"],
        properties: {
          bot: { type: "string" },
          content: { type: "string" },
          chatId: { type: "string" },
          attachments: {},
        },
      },
    },
  ],
};
const relay = {
  id: "t-relay",
  on: { kind: "event", type: "stelis.ChatMessageSent", where: { bot: "bot-watcher" } },
  dispatch: {
    type: "stelis.SendChatMessage",
    payload: { bot: "bot-relay", content: "{{payload.content}}" },
  },
};
const importing = {
  id: "t-import",
  on: { kind: "event", type: "RecipeAdded" },
  dispatch: { type: "AddRecipe", payload: { title: "{{payload.title}}" } },
};
const bots = [
  {
    id: "bot-watcher",
    name: "Watcher",
    tools: [],
    template: "plain",
    config: { instructions: "Watch" },
    version: 3,
  },
  {
    id: "bot-relay",
    name: "Relay",
    tools: [],
    template: "plain",
    config: {},
    version: 1,
    avatar: "nova",
  },
];

function mockApi(status = 200) {
  let saved = { triggers: [relay, importing] as Record<string, unknown>[], version: 3 };
  const fetch = vi.fn(async (url: string, options?: RequestInit) => {
    if (url.endsWith("/api/dynamic-bot-templates")) {
      return json({ templates: [plain] });
    }
    if (url.endsWith("/api/registry")) {
      return json(registry);
    }
    if (url.endsWith("/api/bots")) {
      return json({ bots });
    }
    if (url.endsWith("/api/plugins")) {
      return json({ plugins: [] });
    }
    if (url.endsWith("/api/triggers") && options?.method === "PUT") {
      if (status !== 200) {
        return json(
          { error: { code: "triggers_conflict", message: "The triggers changed." } },
          status,
        );
      }
      const input = JSON.parse(String(options.body)) as {
        triggers: Record<string, unknown>[];
        version: number;
      };
      saved = {
        triggers: input.triggers.map((trigger, index) => ({
          ...trigger,
          id: trigger.id ?? `t-new-${index}`,
        })),
        version: input.version + 1,
      };
      return json(saved);
    }
    if (url.endsWith("/api/triggers")) {
      return json(saved);
    }
    return json({});
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

async function render() {
  mounted = await mount(
    <StelisProvider url="http://stelis.test">
      <Chat dynamicBots open />
    </StelisProvider>,
  );
  await act(async () => MockEventSource.last.caughtUp());
  await settle();
}

const navigation = () =>
  [...chatRoot().querySelectorAll(".stelis-chat-navigation button")].map((node) =>
    node.getAttribute("aria-label"),
  );
const page = () => chatRoot().querySelector(".stelis-chat-triggers-page")!;
const rows = () => [...page().querySelectorAll(".stelis-chat-trigger")];
const sentence = (row: Element) => row.querySelector(".stelis-chat-trigger-sentence")!.textContent;
const button = (text: string) =>
  [...page().querySelectorAll("button")].find(
    (node) => (node.getAttribute("aria-label") ?? node.textContent) === text,
  ) as HTMLButtonElement;
const botPickers = (row: Element) => [...row.querySelectorAll('[aria-label="Bot"]')];
async function openTriggers() {
  await click(chatRoot().querySelector('.stelis-chat-navigation [aria-label="Triggers"]'));
  await settle();
}
const puts = (fetch: ReturnType<typeof vi.fn>) =>
  fetch.mock.calls
    .filter(([, options]) => (options as RequestInit | undefined)?.method === "PUT")
    .map(([url, options]) => [
      String(url).slice(String(url).lastIndexOf("/") + 1),
      JSON.parse(String((options as RequestInit).body)),
    ]);

test("lists every trigger, moves one between bots, adds one without an id, and saves the list once", async () => {
  const fetch = mockApi();
  await render();
  expect(navigation()).toEqual(["Chat", "Triggers", "History", "Settings"]);
  await openTriggers();
  expect(chatRoot().querySelector(".stelis-chat-page strong")?.textContent).toBe("Triggers");
  expect(rows().map(sentence)).toEqual([
    "On stelis.ChatMessageSent event, where bot is @Watcher, send a message to @Relay with content is {{payload.content}}",
    "On RecipeAdded event, dispatch command AddRecipe with title is {{payload.title}}",
  ]);
  expect(rows()[0]!.querySelectorAll(".stelis-chat-mention img")).toHaveLength(2);
  expect(button("Save changes").disabled).toBe(true);
  expect(button("Discard changes").disabled).toBe(true);
  const footer = button("Save changes").closest("footer")!;
  expect(footer.parentElement!.className).toBe("stelis-chat-triggers-page");
  expect(footer.previousElementSibling!.className).toBe("stelis-chat-triggers-all");

  await menuAction(rows()[0]!, "Edit");
  const [sender, recipient] = botPickers(rows()[0]!);
  expect(sender!.textContent).toBe("@Watcher");
  expect(recipient!.textContent).toBe("@Relay");
  await pick(recipient!, "@Watcher");
  await pick(botPickers(rows()[0]!)[0]!, "@Relay");
  expect(sentence(rows()[0]!)).toContain("where bot is @Relay");
  expect(sentence(rows()[0]!)).toContain("send a message to @Watcher");
  expect(button("Save changes").disabled).toBe(false);
  await click(control(rows()[0]!, "Done"));
  expect(sentence(rows()[0]!)).toBe(
    "On stelis.ChatMessageSent event, where bot is @Relay, send a message to @Watcher with content is {{payload.content}}",
  );

  await click(button("Add trigger"));
  await clickMenuItem("Add manually");
  expect(rows()).toHaveLength(3);
  expect(botPickers(rows()[2]!)).toHaveLength(0);
  await click(control(rows()[2]!, "Add to trigger"));
  expect([...popup().querySelectorAll('[role="option"]')].map((node) => node.textContent)).toEqual([
    "where…",
    "then send a message to",
    "then dispatch command",
  ]);
  await click(popup().querySelectorAll('[role="option"]')[2]!);
  expect(control(rows()[2]!, "Command").textContent).toBe("AddRecipe");
  await click(control(rows()[2]!, "Command"));
  const options = [...popup().querySelectorAll('[role="option"]')].map((node) => node.textContent);
  expect(options).not.toContain("stelis.SendBotReply");
  await click(
    [...popup().querySelectorAll('[role="option"]')].find(
      (node) => node.textContent === "AddRecipe",
    )!,
  );
  await click(button("Save changes"));
  await settle();
  expect(page().querySelector('[role="alert"]')?.textContent).toBe(
    "Each required command field needs a value.",
  );
  expect(puts(fetch)).toEqual([]);
  await typeInput(control(rows()[2]!, "title"), "New {{payload.title}}");

  await click(button("Save changes"));
  await settle();
  expect(puts(fetch)).toEqual([
    [
      "triggers",
      {
        triggers: [
          {
            ...relay,
            on: { ...relay.on, where: { bot: "bot-relay" } },
            dispatch: {
              ...relay.dispatch,
              payload: { ...relay.dispatch.payload, bot: "bot-watcher" },
            },
          },
          importing,
          {
            on: { kind: "event", type: "RecipeAdded" },
            dispatch: { type: "AddRecipe", payload: { title: "New {{payload.title}}" } },
          },
        ],
        version: 3,
      },
    ],
  ]);
  expect(button("Save changes").disabled).toBe(true);
  expect(rows().map(sentence)).toEqual([
    "On stelis.ChatMessageSent event, where bot is @Relay, send a message to @Watcher with content is {{payload.content}}",
    "On RecipeAdded event, dispatch command AddRecipe with title is {{payload.title}}",
    "On RecipeAdded event, dispatch command AddRecipe with title is New {{payload.title}}",
  ]);
  await menuAction(rows()[2]!, "Delete");
  await click(button("Save changes"));
  await settle();
  expect(puts(fetch)[1]![1]).toMatchObject({
    triggers: [expect.objectContaining({ id: "t-relay" }), importing],
    version: 4,
  });
});

test("a numeric command field takes a placeholder as well as a number", async () => {
  const fetch = mockApi();
  await render();
  await openTriggers();
  await click(button("Add trigger"));
  await clickMenuItem("Add manually");
  await click(control(rows()[2]!, "Add to trigger"));
  await click(popup().querySelectorAll('[role="option"]')[2]!);
  await pick(control(rows()[2]!, "Command"), "ScaleRecipe");
  await typeInput(control(rows()[2]!, "factor"), "{{payload.servings}}");
  expect(control(rows()[2]!, "factor").value).toBe("{{payload.servings}}");
  await click(button("Save changes"));
  await settle();
  expect(puts(fetch)[0]![1].triggers[2]).toEqual({
    on: { kind: "event", type: "RecipeAdded" },
    dispatch: { type: "ScaleRecipe", payload: { factor: "{{payload.servings}}" } },
  });

  await menuAction(rows()[2]!, "Edit");
  await typeInput(control(rows()[2]!, "factor"), "2");
  await click(button("Save changes"));
  await settle();
  expect(puts(fetch)[1]![1].triggers[2].dispatch.payload).toEqual({ factor: 2 });
});

test("the message preset pre-fills a filter excluding the recipient, which can be removed", async () => {
  const fetch = mockApi();
  await render();
  await openTriggers();
  await click(button("Add trigger"));
  await clickMenuItem("Add manually");
  const row = () => rows()[2]!;
  await pick(control(row(), "On"), "stelis.ChatMessageSent");
  await pick(control(row(), "Add to trigger"), "then send a message to");
  expect(botPickers(row()).map((node) => node.textContent)).toEqual(["@Watcher", "@Relay"]);
  expect(control(row(), "content").value).toBe(
    "{{type}}\nchatId: {{payload.chatId}}\nbot: {{payload.bot}}\ncontent: {{payload.content}}",
  );
  expect(control(row(), "chatId")).toBeNull();
  expect(control(row(), "attachments")).not.toBeNull();
  await click(control(row(), "Done"));
  expect(sentence(row())).toBe(
    "On stelis.ChatMessageSent event, where bot is @Watcher, send a message to @Relay with content is {{type}}\nchatId: {{payload.chatId}}\nbot: {{payload.bot}}\ncontent: {{payload.content}}",
  );
  await menuAction(row(), "Edit");
  await click(control(row(), "Remove filter: bot"));
  expect(botPickers(row()).map((node) => node.textContent)).toEqual(["@Relay"]);
  await click(button("Save changes"));
  await settle();
  expect(puts(fetch)[0]![1].triggers[2]).toEqual({
    on: { kind: "event", type: "stelis.ChatMessageSent" },
    dispatch: {
      type: "stelis.SendChatMessage",
      payload: {
        bot: "bot-relay",
        content:
          "{{type}}\nchatId: {{payload.chatId}}\nbot: {{payload.bot}}\ncontent: {{payload.content}}",
      },
    },
  });
});

test("discards edits, keeps them across screens and through a conflict, and shows the server's reason", async () => {
  const fetch = mockApi(409);
  await render();
  await openTriggers();
  await menuAction(rows()[0]!, "Delete");
  expect(rows()).toHaveLength(1);
  await click(chatRoot().querySelector('.stelis-chat-navigation [aria-label="Chat"]'));
  expect(page().closest("section")!.hidden).toBe(true);
  await openTriggers();
  expect(rows()).toHaveLength(1);
  expect(button("Save changes").disabled).toBe(false);
  await click(button("Discard changes"));
  expect(rows()).toHaveLength(2);
  expect(button("Save changes").disabled).toBe(true);

  await menuAction(rows()[0]!, "Delete");
  await click(button("Save changes"));
  await settle();
  expect(puts(fetch)).toEqual([["triggers", { triggers: [importing], version: 3 }]]);
  expect(page().querySelector('[role="alert"]')?.textContent).toBe("The triggers changed.");
  expect(rows()).toHaveLength(1);
  expect(button("Save changes").disabled).toBe(false);
});

test("a trigger naming an unlisted bot renders and is sent back unchanged, and live events update the list", async () => {
  const fetch = mockApi();
  const original = fetch.getMockImplementation()!;
  const ghost = {
    id: "t-ghost",
    on: { kind: "event", type: "RecipeAdded" },
    dispatch: {
      type: "stelis.SendChatMessage",
      payload: { bot: "bot-gone", content: "x", chatId: "chat-1" },
    },
  };
  fetch.mockImplementation(async (url, options) =>
    url.endsWith("/api/triggers") && options?.method !== "PUT"
      ? json({ triggers: [ghost], version: 1 })
      : original(url, options),
  );
  await render();
  await openTriggers();
  expect(rows().map(sentence)).toEqual([
    "On RecipeAdded event, send a message to @bot-gone with content is x and chatId is chat-1",
  ]);
  await menuAction(rows()[0]!, "Edit");
  expect(control(rows()[0]!, "chatId").value).toBe("chat-1");
  await click(control(rows()[0]!, "Done"));
  await act(async () => {
    MockEventSource.last.deliver(
      { ...envelope(4, "stelis.TriggerAdded", ghost), version: 1 },
      { ...envelope(5, "stelis.TriggerAdded", importing), version: 2 },
    );
  });
  await settle();
  expect(rows()).toHaveLength(2);
  await menuAction(rows()[1]!, "Delete");
  await click(button("Save changes"));
  await settle();
  expect(puts(fetch)).toEqual([["triggers", { triggers: [ghost], version: 2 }]]);
});

test("shows the empty state until a type exists and hides the page without dynamic bots", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url.endsWith("/api/dynamic-bot-templates")) {
        return json({ templates: [plain] });
      }
      if (url.endsWith("/api/registry")) {
        return json({ events: [], commands: [] });
      }
      if (url.endsWith("/api/bots")) {
        return json({ bots: [] });
      }
      if (url.endsWith("/api/triggers")) {
        return json({ triggers: [], version: 0 });
      }
      return json({});
    }),
  );
  await render();
  await openTriggers();
  expect(page().textContent).toContain("This server declares no events or commands to react to.");
  expect(button("Add trigger")).toBeUndefined();
  await mounted?.unmount();
  mounted = await mount(
    <StelisProvider url="http://stelis.test">
      <Chat bot="notes" entries={[]} catchingUp={false} open />
    </StelisProvider>,
  );
  await settle();
  expect(navigation()).toEqual(["Chat", "History", "Settings"]);
});
