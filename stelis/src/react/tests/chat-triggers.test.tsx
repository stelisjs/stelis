// @vitest-environment happy-dom

import {
  chatRoot,
  clickMenuItem,
  control,
  menuAction,
  options,
  pick,
  popup,
} from "./chat-test-root.js";
import { Storage } from "happy-dom";
import { act } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { MockEventSource } from "../../../test/helpers/mock-event-source.js";
import {
  click,
  mount,
  settle,
  submit,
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
    { name: "stelis.TaskFailed", schema: { type: "object" } },
  ],
  commands: [
    {
      name: "AddRecipe",
      schema: { type: "object", required: ["title"], properties: { title: {} } },
    },
  ],
};
const watcherTrigger = { kind: "event", type: "RecipeAdded", message: "Recipe {{payload.title}}" };
const relayTrigger = {
  kind: "event",
  type: "stelis.TaskFailed",
  from: "self",
  send: { type: "AddRecipe", payload: { title: "Failed" } },
};

function mockApi(status = 200) {
  const bots: Record<string, unknown>[] = [
    {
      id: "bot-watcher",
      name: "Watcher",
      tools: [],
      template: "plain",
      config: { instructions: "Watch" },
      newSessionPrompt: "Watch",
      reopenedSessionPrompt: "Keep watching",
      version: 3,
      triggers: [watcherTrigger],
    },
    {
      id: "bot-relay",
      name: "Relay",
      tools: [],
      template: "plain",
      config: {},
      version: 1,
      avatar: "nova",
      triggers: [relayTrigger],
    },
  ];
  const fetch = vi.fn(async (url: string, options?: RequestInit) => {
    if (url.endsWith("/api/dynamic-bot-templates")) return json({ templates: [plain] });
    if (url.endsWith("/api/registry")) return json(registry);
    if (url.endsWith("/api/bots")) return json({ bots });
    if (url.endsWith("/api/plugins")) return json({ plugins: [] });
    if (url.endsWith("/api/runs")) return json({ runs: [] });
    if (url.includes("/api/bots/") && options?.method === "PUT") {
      if (status !== 200)
        return json({ error: { code: "version_conflict", message: "Bot changed." } }, status);
      const id = decodeURIComponent(url.slice(url.lastIndexOf("/") + 1));
      const at = bots.findIndex((bot) => bot.id === id);
      const input = JSON.parse(String(options.body));
      bots[at] = { ...bots[at], ...input, id, version: input.version + 1 };
      return json(bots[at]);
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

test("lists every bot's triggers tagged by bot, retags and adds, and saves each changed bot", async () => {
  const fetch = mockApi();
  await render();
  expect(navigation()).toEqual(["Chat", "Triggers", "Settings"]);
  await openTriggers();
  expect(chatRoot().querySelector(".stelis-chat-page strong")?.textContent).toBe("Triggers");
  expect(chatRoot().activeElement?.getAttribute("aria-label")).toMatch(/^Trigger menu/);
  expect(rows().map(sentence)).toEqual([
    "On stelis.TaskFailed event fired by @Relay, dispatch command AddRecipe as @Relay with title is Failed",
    "On RecipeAdded event, send a message to @Watcher with Recipe {{payload.title}}",
  ]);
  expect(rows()[0]!.querySelector(".stelis-chat-mention img")).not.toBeNull();
  expect(button("Save changes").disabled).toBe(true);
  expect(button("Discard changes").disabled).toBe(true);

  await menuAction(rows()[1]!, "Edit");
  expect(control(rows()[1]!, "Bot").textContent).toBe("@Watcher");
  await click(control(rows()[1]!, "Bot"));
  expect(options()).toEqual(["@Relay", "@Watcher"]);
  await click(popup().querySelectorAll('[role="option"]')[0]!);
  expect(control(rows()[1]!, "Bot").textContent).toBe("@Relay");
  expect(sentence(rows()[1]!)).toContain("send a message to @Relay with");
  expect(button("Save changes").disabled).toBe(false);
  await click(control(rows()[1]!, "Done"));
  expect(sentence(rows()[1]!)).toBe(
    "On RecipeAdded event, send a message to @Relay with Recipe {{payload.title}}",
  );

  await click(button("Add trigger"));
  await clickMenuItem("Add manually");
  expect(rows()).toHaveLength(3);
  expect(control(rows()[2]!, "Bot")).toBeNull();
  await pick(control(rows()[2]!, "Add to trigger"), "then send a message to");
  expect(control(rows()[2]!, "Bot").textContent).toBe("@Relay");
  await pick(control(rows()[2]!, "Bot"), "@Watcher");
  expect(sentence(rows()[2]!)).toContain("send a message to @Watcher with");
  await typeInput(control(rows()[2]!, "Message"), "");
  await submit(page());
  expect(page().querySelector('[role="alert"]')?.textContent).toBe(
    "Each trigger needs a type and an action.",
  );
  expect(puts(fetch)).toEqual([]);
  await typeInput(control(rows()[2]!, "Message"), "New {{payload.title}}");

  await submit(page());
  await settle();
  expect(puts(fetch)).toEqual([
    [
      "bot-relay",
      {
        name: "Relay",
        template: "plain",
        config: {},
        avatar: "nova",
        triggers: [relayTrigger, watcherTrigger],
        version: 1,
      },
    ],
    [
      "bot-watcher",
      {
        name: "Watcher",
        template: "plain",
        config: { instructions: "Watch" },
        newSessionPrompt: "Watch",
        reopenedSessionPrompt: "Keep watching",
        triggers: [{ kind: "event", type: "RecipeAdded", message: "New {{payload.title}}" }],
        version: 3,
      },
    ],
  ]);
  expect(button("Save changes").disabled).toBe(true);
  expect(rows().map(sentence)).toEqual([
    "On stelis.TaskFailed event fired by @Relay, dispatch command AddRecipe as @Relay with title is Failed",
    "On RecipeAdded event, send a message to @Relay with Recipe {{payload.title}}",
    "On RecipeAdded event, send a message to @Watcher with New {{payload.title}}",
  ]);

  await click(chatRoot().querySelector('.stelis-chat-navigation [aria-label="Chat"]'));
  await click(
    [...chatRoot().querySelectorAll(".stelis-chat-bot-row")].find((row) =>
      row.textContent?.includes("Relay"),
    ) ?? null,
  );
  await click(
    [...chatRoot().querySelectorAll(".stelis-chat-toolbar button")].find(
      (node) => node.textContent === "Settings",
    ) ?? null,
  );
  await click(
    [...chatRoot().querySelectorAll(".stelis-chat-create-nav button")].find(
      (node) => node.textContent === "Triggers",
    ) ?? null,
  );
  const own = [
    ...chatRoot().querySelectorAll(
      '.stelis-chat-create section[aria-label="Triggers"] .stelis-chat-trigger',
    ),
  ];
  expect(own.map(sentence)).toEqual([
    "On stelis.TaskFailed event fired by @Relay, dispatch command AddRecipe with title is Failed",
    "On RecipeAdded event, send a message to @Relay with Recipe {{payload.title}}",
  ]);
  expect(own[0]!.querySelector('[aria-label="Bot"]')).toBeNull();
});

test("a dispatch trigger names its bot after the command on the page, and fired by is optional", async () => {
  mockApi();
  await render();
  await openTriggers();
  await menuAction(rows()[0]!, "Edit");
  await click(control(rows()[0]!, "Remove fired by"));
  expect(control(rows()[0]!, "Fired by")).toBeNull();
  expect(control(rows()[0]!, "Bot").textContent).toBe("@Relay");
  expect(control(rows()[0]!, "Add to trigger")).toBeNull();
  await click(control(rows()[0]!, "Done"));
  expect(sentence(rows()[0]!)).toBe(
    "On stelis.TaskFailed event, dispatch command AddRecipe as @Relay with title is Failed",
  );
  await menuAction(rows()[0]!, "Edit");
  await pick(control(rows()[0]!, "Bot"), "@Watcher");
  expect(sentence(rows()[0]!)).toContain("dispatch command AddRecipe as @Watcher with");
  await pick(control(rows()[0]!, "Bot"), "@Relay");
  await click(control(rows()[0]!, "Done"));
  await submit(page());
  await settle();
  expect(puts(vi.mocked(fetch))[0]![1].triggers).toEqual([
    {
      kind: "event",
      type: "stelis.TaskFailed",
      send: { type: "AddRecipe", payload: { title: "Failed" } },
    },
  ]);
});

test("discards edits, keeps them across screens and when a save fails, and shows the server's reason", async () => {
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
  await submit(page());
  await settle();
  expect(puts(fetch)).toHaveLength(1);
  expect(page().querySelector('[role="alert"]')?.textContent).toBe("Bot changed.");
  expect(rows()).toHaveLength(1);
  expect(button("Save changes").disabled).toBe(false);
});

test("shows the empty state until a bot exists and hides the page without dynamic bots", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url.endsWith("/api/dynamic-bot-templates")) return json({ templates: [plain] });
      if (url.endsWith("/api/registry")) return json(registry);
      if (url.endsWith("/api/bots")) return json({ bots: [] });
      return json({});
    }),
  );
  await render();
  await openTriggers();
  expect(page().querySelector('[role="status"]')?.textContent).toBe("No bots available.");
  expect(button("Add trigger")).toBeUndefined();
  await mounted?.unmount();
  mounted = await mount(
    <StelisProvider url="http://stelis.test">
      <Chat bot="notes" entries={[]} catchingUp={false} open />
    </StelisProvider>,
  );
  await settle();
  expect(navigation()).toEqual(["Chat", "Settings"]);
});
