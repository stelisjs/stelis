// @vitest-environment happy-dom

import {
  chatRoot,
  clickMenuItem,
  control,
  menuAction,
  menuItem,
  options,
  pick,
  popup,
} from "./chat-test-root.js";
import { Storage } from "happy-dom";
import { act } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { MockEventSource, envelope } from "../../../test/helpers/mock-event-source.js";
import {
  click,
  mount,
  press,
  settle,
  submit,
  type as typeInput,
  type Mounted,
} from "../../../test/helpers/react.js";
import { Chat, StelisProvider } from "../index.js";
import { CHAT_BOT_AVATARS, botAvatarUrl } from "../chat-bot-avatars.js";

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
const templates = [
  {
    name: "claude",
    newSessionPrompt: "Help with {{pendingMessages}}",
    reopenedSessionPrompt: "Continue {{pendingMessages}}",
    reopens: true,
    withinMs: 300000,
    configurable: {
      type: "object",
      properties: {
        model: { type: "string", enum: ["sonnet", "opus"], default: "sonnet", title: "Model" },
        allowedTools: {
          type: "array",
          items: { type: "string", enum: ["Read", "WebSearch", "Bash"] },
          default: ["Read"],
          title: "Allowed tools",
        },
        count: { type: "integer", minimum: 1, default: 2 },
        enabled: { type: "boolean", default: true },
        extra: { type: "object", default: { tone: "brief" } },
      },
    },
  },
  {
    name: "plain",
    newSessionPrompt: "Help",
    reopenedSessionPrompt: "Continue",
    reopens: false,
    configurable: {
      type: "object",
      properties: { instructions: { type: "string", default: "Help" } },
    },
  },
];

const buttons = (text: string) =>
  [...chatRoot().querySelectorAll("button")].find(
    (node) => (node.getAttribute("aria-label") ?? node.textContent) === text,
  ) ?? null;
const inputFor = (text: string) => {
  const label = [...chatRoot().querySelectorAll("label")].find(
    (node) => node.textContent === text,
  )!;
  return label.htmlFor ? chatRoot().getElementById(label.htmlFor) : label.querySelector("input");
};
const form = () => chatRoot().querySelector('form[aria-label="New bot"]');
const botSettings = () =>
  [...chatRoot().querySelectorAll(".stelis-chat-toolbar button")].find(
    (node) => node.textContent === "Settings",
  ) ?? null;
const menu = (text: string) =>
  [...chatRoot().querySelectorAll(".stelis-chat-create-nav button")].find(
    (node) => node.textContent === text,
  ) ?? null;
const nameInput = () => inputFor("Bot");
const command = (caption: string) =>
  [...chatRoot().querySelectorAll(".stelis-chat-command")]
    .find((node) => node.querySelector(":scope > span")?.textContent === caption)
    ?.querySelector("code") ?? null;
const hasLabel = (text: string) =>
  [...chatRoot().querySelectorAll("label")].some((node) => node.textContent === text);
async function chooseTemplate(name: string) {
  await click(inputFor("Template"));
  await click(
    [...chatRoot().querySelectorAll('[role="option"]')].find((node) => node.textContent === name)!,
  );
}
async function render() {
  mounted = await mount(
    <StelisProvider url="http://stelis.test">
      <Chat dynamicBots open />
    </StelisProvider>,
  );
}

const relayTrigger = {
  id: "t-relay",
  on: { kind: "event", type: "stelis.ChatMessageSent", where: { bot: "bot-watcher" } },
  dispatch: {
    type: "stelis.SendChatMessage",
    payload: { bot: "bot-relay", content: "{{payload.content}}" },
  },
};
const importTrigger = {
  id: "t-import",
  on: { kind: "event", type: "RecipeAdded" },
  dispatch: { type: "AddRecipe", payload: { title: "{{payload.title}}" } },
};
const watcherTrigger = {
  id: "t-watcher",
  on: { kind: "event", type: "RecipeAdded", where: { title: "Soup" } },
  dispatch: {
    type: "stelis.SendChatMessage",
    payload: { bot: "bot-watcher", content: "Soup!" },
  },
};

function mockApi(names: string[] = []) {
  let triggers: { triggers: Record<string, unknown>[]; version: number } = {
    triggers: [relayTrigger, importTrigger, watcherTrigger],
    version: 3,
  };
  const fetch = vi.fn(async (url: string, options?: RequestInit) => {
    if (url.endsWith("/api/dynamic-bot-templates")) return json({ templates });
    if (url.endsWith("/api/registry"))
      return json({
        events: [
          {
            name: "RecipeAdded",
            schema: {
              type: "object",
              required: ["title", "tags", "source"],
              properties: {
                title: { type: "string", description: "Display title" },
                tags: { type: "array", items: { type: "string" } },
                servings: { type: "integer" },
                mood: { enum: ["warm", "cold"] },
                source: { type: "object", properties: { url: { type: "string" } } },
              },
            },
          },
          { name: "stelis.RunFailed", schema: { type: "object" } },
        ],
        commands: [
          {
            name: "AddRecipe",
            schema: { type: "object", required: ["title"], properties: { title: {} } },
          },
          {
            name: "stelis.SendChatMessage",
            schema: {
              type: "object",
              required: ["bot", "content"],
              properties: {
                bot: { type: "string" },
                content: { type: "string" },
                attachments: {},
              },
            },
          },
        ],
        triggerTemplates: [
          {
            name: "warm",
            title: "Warm recipe added",
            description: "Pick the mood to watch.",
            trigger: {
              on: { kind: "event", type: "RecipeAdded", where: { mood: "", servings: 4 } },
              dispatch: {
                type: "stelis.SendChatMessage",
                payload: { bot: "", content: "Warm {{payload.title}}" },
              },
            },
          },
          {
            name: "relay",
            title: "Relay failures",
            trigger: {
              on: { kind: "event", type: "stelis.RunFailed" },
              dispatch: { type: "AddRecipe", payload: { title: "Failed: {{payload.reason}}" } },
            },
          },
        ],
      });
    if (url.endsWith("/api/bots/preview")) {
      const input = JSON.parse(String(options?.body));
      return json({
        newSession: `claude --model ${input.config.model} {{newSessionPrompt}}`,
        stateVariables:
          input.template === "plain" ? [] : ["model", "pendingMessages", "recentMessages"],
        stateValues:
          input.template === "plain"
            ? {}
            : {
                model: { value: input.config.model },
                pendingMessages: { source: "pendingMessages" },
                recentMessages: { source: "recentMessages", withinMs: 300000 },
              },
        reopenSession:
          input.template === "plain"
            ? null
            : `claude --resume {{resumeSessionId}} {{reopenedSessionPrompt}}`,
      });
    }
    if (url.endsWith("/api/bots") && options?.method === "POST") {
      const input = JSON.parse(String(options.body));
      names.push(input.name);
      return json({ ...input, id: `bot-${input.name}`, version: 1 }, 201);
    }
    if (url.endsWith("/api/bots"))
      return json({ bots: names.map((name) => ({ id: `bot-${name}`, name })) });
    if (url.endsWith("/chats") && options?.method === "POST") return json({ chatId: "chat" }, 201);
    if (url.endsWith("/api/terminals")) return json({ terminals: [] });
    if (url.endsWith("/api/triggers") && options?.method === "PUT") {
      const input = JSON.parse(String(options.body));
      triggers = {
        triggers: input.triggers.map((trigger: { id?: string }, index: number) => ({
          ...trigger,
          id: trigger.id ?? `t-new-${index}`,
        })),
        version: input.version + 1,
      };
      return json(triggers);
    }
    if (url.endsWith("/api/triggers")) return json(triggers);
    return json({});
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

test("creates a bot with schema defaults and edited typed settings, then receives live replies", async () => {
  const fetch = mockApi();
  await render();
  await act(async () => MockEventSource.last.caughtUp());
  await settle();
  await click(buttons("New bot"));
  expect(chatRoot().activeElement).toBe(nameInput());
  expect(chatRoot().querySelector(".stelis-chat-avatar-options")).toBeNull();
  expect(chatRoot().querySelectorAll(".stelis-chat-avatar-trigger img")).toHaveLength(1);
  await click(chatRoot().querySelector(".stelis-chat-avatar-trigger"));
  const avatars = chatRoot().querySelectorAll(".stelis-chat-avatar-options button");
  expect(avatars).toHaveLength(CHAT_BOT_AVATARS.length);
  expect(
    chatRoot().querySelectorAll('.stelis-chat-avatar-options [aria-pressed="true"]'),
  ).toHaveLength(1);
  expect(new Set(CHAT_BOT_AVATARS.map((entry) => entry.src)).size).toBe(CHAT_BOT_AVATARS.length);
  await click(avatars[19]!);
  expect(chatRoot().querySelector(".stelis-chat-avatar-options")).toBeNull();
  expect(chatRoot().querySelector(".stelis-chat-avatar-trigger img")?.getAttribute("src")).toBe(
    botAvatarUrl("cobalt"),
  );
  await typeInput(nameInput(), "Researcher");
  await click(inputFor("Model"));
  await click(
    [...chatRoot().querySelectorAll('[role="option"]')].find(
      (node) => node.textContent === "opus",
    )!,
  );
  const tools = inputFor("Allowed tools") as HTMLButtonElement;
  expect(tools.getAttribute("aria-haspopup")).toBe("menu");
  expect(tools.textContent).toBe("Read");
  await click(tools);
  const option = (text: string) =>
    [...chatRoot().querySelectorAll('[role="menuitemcheckbox"]')].find(
      (node) => node.textContent === text,
    )!;
  expect(option("Read").getAttribute("aria-checked")).toBe("true");
  expect(option("WebSearch").getAttribute("aria-checked")).toBe("false");
  await click(option("WebSearch"));
  expect(tools.getAttribute("aria-expanded")).toBe("true");
  expect(option("WebSearch").getAttribute("aria-checked")).toBe("true");
  await click(option("Bash"));
  expect(tools.textContent).toBe("Read, WebSearch and 1 more");
  await click(option("Bash"));
  expect(tools.textContent).toBe("Read, WebSearch");
  await press(tools, "Escape");
  expect(tools.getAttribute("aria-expanded")).toBe("false");
  await click(inputFor("Enabled"));
  await submit(form());
  const post = fetch.mock.calls.find(
    ([url, options]) => url.endsWith("/api/bots") && options?.method === "POST",
  );
  expect(JSON.parse(String(post![1]!.body))).toEqual({
    name: "Researcher",
    avatar: "cobalt",
    withinMs: 300000,
    newSessionPrompt: "Help with {{pendingMessages}}",
    template: "claude",
    config: {
      model: "opus",
      allowedTools: ["Read", "WebSearch"],
      count: 2,
      enabled: false,
      extra: { tone: "brief" },
    },
  });
  expect(form()).toBeNull();
  expect(chatRoot().querySelector(".stelis-chat-title strong")?.textContent).toBe("Researcher");
  await typeInput(chatRoot().querySelector(".stelis-chat-compose textarea")!, "Hello");
  await submit(chatRoot().querySelector(".stelis-chat-compose"));
  expect(fetch.mock.calls.some(([url]) => url.endsWith("/api/bots/bot-Researcher/chats"))).toBe(
    true,
  );
  await act(async () => {
    MockEventSource.last.deliver(
      envelope(1, "stelis.DynamicBotCreated", {
        id: "bot-Researcher",
        name: "Researcher",
        template: "claude",
        config: {},
      }),
      envelope(2, "stelis.ChatOpened", {
        chatId: "chat",
        bot: "bot-Researcher",
      }),
      envelope(3, "stelis.ChatMessageReceived", {
        chatId: "chat",
        messageId: "m1",
        content: "Hello",
      }),
      envelope(4, "stelis.ChatMessageSent", {
        chatId: "chat",
        messageId: "m2",
        content: "Ready to help",
      }),
    );
    MockEventSource.last.caughtUp();
  });
  await settle();
  expect(chatRoot().querySelector('[role="log"]')?.textContent).toContain("Ready to help");
  expect(chatRoot().querySelectorAll(".stelis-chat-bot-row")).toHaveLength(1);
});

test("restores existing bots and conversations from replay without showing unavailable bots", async () => {
  mockApi(["Saved"]);
  await render();
  await act(async () => {
    MockEventSource.last.deliver(
      envelope(1, "stelis.DynamicBotCreated", {
        id: "bot-Saved",
        name: "Saved",
        template: "claude",
        config: {},
      }),
      envelope(2, "stelis.DynamicBotCreated", {
        id: "bot-Unavailable",
        name: "Unavailable",
        template: "removed",
        config: {},
      }),
      envelope(3, "stelis.ChatOpened", {
        chatId: "saved-chat",
        bot: "bot-Saved",
      }),
      envelope(4, "stelis.ChatMessageSent", {
        chatId: "saved-chat",
        messageId: "reply",
        content: "Saved reply",
      }),
    );
    MockEventSource.last.caughtUp();
  });
  await settle();
  expect(chatRoot().querySelectorAll(".stelis-chat-bot-row")).toHaveLength(1);
  await click(chatRoot().querySelector(".stelis-chat-bot-row"));
  expect(chatRoot().querySelector('[role="log"]')?.textContent).toContain("Saved reply");
});

test("switching templates resets settings; cancel makes no write", async () => {
  const fetch = mockApi();
  await render();
  await click(buttons("New bot"));
  await typeInput(nameInput(), "Notes");
  await chooseTemplate("plain");
  expect(inputFor("Template")?.textContent).toBe("plain");
  expect(inputFor("Instructions")).toBeDefined();
  await submit(form());
  const post = fetch.mock.calls.find(
    ([url, options]) => url.endsWith("/api/bots") && options?.method === "POST",
  );
  expect(JSON.parse(String(post![1]!.body)).config).toEqual({ instructions: "Help" });
  await click(buttons("New bot"));
  await click(buttons("Cancel"));
  expect(form()).toBeNull();
  expect(
    fetch.mock.calls.filter(
      ([url, options]) => url.endsWith("/api/bots") && options?.method === "POST",
    ),
  ).toHaveLength(1);
});

test("the editor's back button returns to the conversation and its close button closes the chat", async () => {
  mockApi();
  const onOpenChange = vi.fn();
  mounted = await mount(
    <StelisProvider url="http://stelis.test">
      <Chat dynamicBots open onOpenChange={onOpenChange} />
    </StelisProvider>,
  );
  await click(buttons("New bot"));
  expect(form()).not.toBeNull();
  await click(buttons("Back"));
  expect(form()).toBeNull();
  expect(onOpenChange).not.toHaveBeenCalled();
  await click(buttons("New bot"));
  await click(buttons("close chat"));
  expect(onOpenChange).toHaveBeenCalledWith(false);
});

test("keeps values on server validation errors and blocks malformed JSON locally", async () => {
  const fetch = mockApi();
  const original = fetch.getMockImplementation()!;
  fetch.mockImplementation(async (url, options) =>
    options?.method === "POST"
      ? json(
          {
            error: {
              code: "invalid_bot_config",
              message: "Invalid model.",
              details: [{ path: ["model"], message: "Choose an available model." }],
            },
          },
          400,
        )
      : original(url, options),
  );
  await render();
  await click(buttons("New bot"));
  await typeInput(nameInput(), "Kept");
  await typeInput(form()!.querySelector(".stelis-chat-config-json")!, "bad json");
  await submit(form());
  expect(
    fetch.mock.calls.some(
      ([url, options]) => url.endsWith("/api/bots") && options?.method === "POST",
    ),
  ).toBe(false);
  expect(chatRoot().querySelector('[role="alert"]')?.textContent).toBe(
    "Check the highlighted settings.",
  );
  await typeInput(form()!.querySelector(".stelis-chat-config-json")!, "{}");
  await submit(form());
  expect(chatRoot().querySelector('[role="alert"]')?.textContent).toBe("Invalid model.");
  expect((nameInput() as HTMLInputElement).value).toBe("Kept");
  expect(form()!.textContent).toContain("Choose an available model.");
});

test("discovery errors offer retry, while an empty template list has no create button", async () => {
  const fetch = mockApi();
  fetch.mockResolvedValue(json({ error: { message: "Offline" } }, 503));
  await render();
  expect(chatRoot().querySelector('[role="alert"]')?.textContent).toContain(
    "Could not load bot templates.",
  );
  fetch.mockImplementation(async (url) =>
    json(
      url.endsWith("/api/bots")
        ? { bots: [] }
        : url.endsWith("/api/registry")
          ? { events: [], commands: [] }
          : { templates: [] },
    ),
  );
  await click(buttons("Retry"));
  expect(chatRoot().querySelector('[role="alert"]')).toBeNull();
  expect(buttons("New bot")).toBeNull();
});

test("previews option and prompt edits, ignores stale responses, and saves the edited prompts", async () => {
  const fetch = mockApi();
  const original = fetch.getMockImplementation()!;
  let first: ((value: Response) => void) | undefined;
  let previews = 0;
  fetch.mockImplementation(async (url, options) => {
    if (url.endsWith("/preview") && ++previews === 1)
      return new Promise<Response>((resolve) => {
        first = resolve;
      });
    return original(url, options);
  });
  await render();
  await click(buttons("New bot"));
  await vi.waitFor(() => expect(first).toBeDefined());
  await typeInput(nameInput(), "Editor");
  await click(inputFor("Model"));
  await click(
    [...chatRoot().querySelectorAll('[role="option"]')].find(
      (node) => node.textContent === "opus",
    )!,
  );
  await typeInput(inputFor("New session prompt")!, "Be concise.");
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 300));
  });
  const commands = chatRoot().querySelector('section[aria-label="Commands"]')!;
  expect(commands.closest('[aria-label="CLI commands"]')).not.toBeNull();
  expect(commands.contains(command("CLI command executed on new session"))).toBe(true);
  expect(command("CLI command executed on new session")?.textContent).toBe(
    "claude --model opus {{newSessionPrompt}}",
  );
  expect(command("CLI command executed on reused session")?.textContent).toContain(
    "{{reopenedSessionPrompt}}",
  );
  const toggle = command("CLI command executed on new session")!.closest("button")!;
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  await click(toggle);
  expect(toggle.getAttribute("aria-expanded")).toBe("true");
  const reference = chatRoot().querySelector('section[aria-label="Triggers"]')!;
  expect(reference.querySelector("pre")).toBeNull();
  expect(reference.textContent).not.toContain("Variables");
  for (const prompt of ["New session prompt"]) {
    const trigger = form()!.querySelector(`button[aria-label="Variables: ${prompt}"]`)!;
    await act(async () => (trigger as HTMLElement).focus());
    const tooltip = chatRoot().querySelector('[role="tooltip"]')!;
    expect([...tooltip.querySelectorAll("li")].map((node) => node.textContent)).toEqual([
      "{{model}}",
      "{{pendingMessages}}",
      "{{recentMessages}}",
    ]);
    await press(trigger, "Escape");
    expect(chatRoot().querySelector('[role="tooltip"]')).toBeNull();
  }
  expect(reference.textContent).not.toContain("Be concise.");
  const request = fetch.mock.calls.filter(([url]) => url.endsWith("/preview")).at(-1)!;
  expect(JSON.parse(String(request[1]?.body))).toMatchObject({ newSessionPrompt: "Be concise." });
  await act(async () => {
    first!(json({ newSession: "stale", reopenSession: "stale" }));
  });
  expect(command("CLI command executed on new session")?.textContent).not.toContain("stale");
  await submit(form());
  const saved = fetch.mock.calls.find(
    ([url, options]) => url.endsWith("/api/bots") && options?.method === "POST",
  );
  expect(JSON.parse(String(saved![1]!.body))).toMatchObject({ newSessionPrompt: "Be concise." });
});

test("a preview validation failure clears old commands and recovers on valid input", async () => {
  const fetch = mockApi();
  const original = fetch.getMockImplementation()!;
  fetch.mockImplementation(async (url, options) => {
    if (url.endsWith("/preview") && JSON.parse(String(options?.body)).newSessionPrompt === "fail") {
      return json({ error: { message: "Preview unavailable" } }, 400);
    }
    return original(url, options);
  });
  await render();
  await click(buttons("New bot"));
  await typeInput(inputFor("New session prompt")!, "fail");
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 300));
  });
  expect(chatRoot().querySelector(".stelis-chat-command-preview")?.textContent).toContain(
    "Preview unavailable",
  );
  expect(chatRoot().querySelector(".stelis-chat-command")).toBeNull();
  await chooseTemplate("plain");
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 300));
  });
  expect(command("CLI command executed on new session")).not.toBeNull();
  expect(command("CLI command executed on reused session")).toBeNull();
  expect(hasLabel("New session per message")).toBe(false);
  await act(async () =>
    form()!
      .querySelector<HTMLElement>('button[aria-label="Variables: New session prompt"]')!
      .focus(),
  );
  expect(chatRoot().querySelector('[role="tooltip"]')?.textContent).toContain(
    "This template does not define state variables.",
  );
  expect(chatRoot().querySelector('[role="tooltip"]')?.textContent).not.toContain(
    "pendingMessages",
  );
});

test("new session per message hides the window in minutes and saves zero when checked", async () => {
  const fetch = mockApi();
  await render();
  await click(buttons("New bot"));
  const perMessage = () => inputFor("New session per message") as HTMLInputElement;
  expect(perMessage().checked).toBe(false);
  expect((inputFor("Minutes") as HTMLInputElement).value).toBe("5");
  expect(form()!.textContent).toContain("Continue the previous session");
  await typeInput(nameInput(), "Reuse");
  await typeInput(inputFor("Minutes"), "2");
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 300));
  });
  expect(command("CLI command executed on reused session")).not.toBeNull();
  await click(perMessage());
  expect(perMessage().checked).toBe(true);
  expect(command("CLI command executed on new session")).not.toBeNull();
  expect(command("CLI command executed on reused session")).toBeNull();
  expect(hasLabel("Minutes")).toBe(false);
  expect(form()!.textContent).not.toContain("Continue the previous session");
  await submit(form());
  const saved = JSON.parse(
    String(
      fetch.mock.calls.find(
        ([url, options]) => url.endsWith("/api/bots") && options?.method === "POST",
      )![1]!.body,
    ),
  );
  expect(saved.withinMs).toBe(0);
  expect(saved).not.toHaveProperty("reopenedSessionPrompt");
  await click(buttons("New bot"));
  await typeInput(nameInput(), "Minutes");
  await typeInput(inputFor("Minutes"), "2");
  await submit(form());
  expect(
    JSON.parse(
      String(
        fetch.mock.calls
          .filter(([url, options]) => url.endsWith("/api/bots") && options?.method === "POST")
          .at(-1)![1]!.body,
      ),
    ).withinMs,
  ).toBe(120000);
});

test("an invalid reuse window prevents creation and resets with the template", async () => {
  const fetch = mockApi();
  await render();
  await click(buttons("New bot"));
  await typeInput(nameInput(), "Invalid duration");
  await typeInput(inputFor("Minutes"), "-1");
  await submit(form());
  expect(form()!.textContent).toContain("Enter a number of minutes greater than zero.");
  expect(
    fetch.mock.calls.some(
      ([url, options]) => url.endsWith("/api/bots") && options?.method === "POST",
    ),
  ).toBe(false);
  await chooseTemplate("plain");
  expect(hasLabel("New session per message")).toBe(false);
  await chooseTemplate("claude");
  expect((inputFor("New session per message") as HTMLInputElement).checked).toBe(false);
  expect((inputFor("Minutes") as HTMLInputElement).value).toBe("5");
});

test("the side menu shows one panel at a time and opens the panel with the first issue", async () => {
  mockApi();
  await render();
  await click(buttons("New bot"));
  const panel = (label: string) =>
    chatRoot().querySelector(`.stelis-chat-create-layout [aria-label="${label}"]:not(form)`)!;
  const current = () =>
    chatRoot().querySelector('.stelis-chat-create-nav button[aria-current="true"]')?.textContent;
  expect(
    [...chatRoot().querySelectorAll(".stelis-chat-create-nav button")].map(
      (node) => node.textContent,
    ),
  ).toEqual(["Bot profile", "CLI commands", "Triggers"]);
  expect(current()).toBe("Bot profile");
  expect(panel("Bot profile").closest("[hidden]")).toBeNull();
  expect(panel("CLI commands").closest("[hidden]")).not.toBeNull();
  expect(panel("Triggers").closest("[hidden]")).not.toBeNull();
  await click(menu("Triggers"));
  expect(current()).toBe("Triggers");
  expect(panel("Bot profile").closest("[hidden]")).not.toBeNull();
  expect(panel("Triggers").closest("[hidden]")).toBeNull();
  await typeInput(nameInput(), "Tabs");
  await click(menu("CLI commands"));
  await typeInput(inputFor("Minutes"), "-1");
  await click(menu("Bot profile"));
  await submit(form());
  expect(current()).toBe("CLI commands");
  expect(panel("CLI commands").closest("[hidden]")).toBeNull();
});

test("assigns a random avatar once per new form and preserves it while changing settings", async () => {
  mockApi();
  vi.spyOn(Math, "random").mockReturnValue(0.999);
  await render();
  await click(buttons("New bot"));
  const selected = () =>
    (chatRoot().querySelector(".stelis-chat-avatar-trigger") as HTMLButtonElement).value;
  expect(selected()).toBe(CHAT_BOT_AVATARS.at(-1)!.id);
  const trigger = chatRoot().querySelector(".stelis-chat-avatar-trigger") as HTMLButtonElement;
  await click(trigger);
  expect(trigger.getAttribute("aria-expanded")).toBe("true");
  await press(trigger, "Escape");
  expect(trigger.getAttribute("aria-expanded")).toBe("false");
  expect(chatRoot().querySelector(".stelis-chat-panel")?.hasAttribute("data-open")).toBe(true);
  await click(trigger);
  await settle(1);
  await click(nameInput());
  expect(trigger.getAttribute("aria-expanded")).toBe("false");
  await click(trigger);
  await click(chatRoot().querySelector('.stelis-chat-avatar-options button[value="orbit"]'));
  expect(trigger.getAttribute("aria-expanded")).toBe("false");
  expect(selected()).toBe("orbit");
  // Restore the last portrait before checking that subsequent edits preserve it.
  await click(trigger);
  await click(
    chatRoot().querySelector(
      `.stelis-chat-avatar-options button[value="${CHAT_BOT_AVATARS.at(-1)!.id}"]`,
    ),
  );
  vi.mocked(Math.random).mockReturnValue(0);
  await typeInput(nameInput(), "Random");
  await chooseTemplate("plain");
  expect(selected()).toBe(CHAT_BOT_AVATARS.at(-1)!.id);
  await click(buttons("Cancel"));
  await click(buttons("New bot"));
  expect(selected()).toBe("orbit");
});

test("edits the current bot with saved settings, retains drafts, and applies remote updates", async () => {
  const fetch = mockApi(["Saved"]);
  const original = fetch.getMockImplementation()!;
  let saved = {
    id: "bot-Saved",
    name: "Saved",
    template: "claude",
    version: 1,
    avatar: "mint",
    config: {
      model: "opus",
      count: 7,
      enabled: false,
      allowedTools: ["WebSearch"],
      extra: { tone: "detailed" },
    },
    newSessionPrompt: "Saved prompt",
    reopenedSessionPrompt: "Saved continuation",
    withinMs: 12345,
  };
  let fail = true;
  fetch.mockImplementation(async (url, options) => {
    if (url.endsWith("/api/bots/bot-Saved") && options?.method === "PUT") {
      if (fail) return json({ error: { message: "Save failed" } }, 500);
      const input = JSON.parse(String(options.body));
      expect(input.version).toBe(saved.version);
      saved = { ...input, id: saved.id, version: saved.version + 1 };
      return json(saved);
    }
    if (url.endsWith("/api/bots") && options?.method === "GET") return json({ bots: [saved] });
    return original(url, options);
  });
  await render();
  await act(async () => {
    MockEventSource.last.deliver(
      envelope(1, "stelis.DynamicBotCreated", saved),
      envelope(2, "stelis.ChatOpened", {
        chatId: "existing",
        bot: "bot-Saved",
      }),
      envelope(3, "stelis.ChatMessageSent", {
        chatId: "existing",
        messageId: "reply",
        content: "Existing reply",
      }),
    );
    MockEventSource.last.caughtUp();
  });
  await settle();
  await click(chatRoot().querySelector(".stelis-chat-bot-row"));
  await typeInput(chatRoot().querySelector(".stelis-chat-compose textarea")!, "Unsent draft");
  await click(botSettings());
  const editForm = () => chatRoot().querySelector('form[aria-label="Settings"]');
  expect(editForm()).not.toBeNull();
  expect(chatRoot().querySelector(".stelis-chat-bot-row")!.getAttribute("aria-current")).toBe(
    "true",
  );
  expect((nameInput() as HTMLInputElement).readOnly).toBe(false);
  await typeInput(nameInput(), "Renamed");
  expect((inputFor("New session prompt") as HTMLTextAreaElement).value).toBe("Saved prompt");
  expect((inputFor("Extra") as HTMLTextAreaElement).value).toContain('"detailed"');
  expect((chatRoot().querySelector(".stelis-chat-avatar-trigger") as HTMLButtonElement).value).toBe(
    "mint",
  );
  expect((inputFor("New session per message") as HTMLInputElement).checked).toBe(false);
  expect((inputFor("Minutes") as HTMLInputElement).value).toBe("0.20575");
  await click(chatRoot().querySelector(".stelis-chat-avatar-trigger"));
  await click(chatRoot().querySelector('.stelis-chat-avatar-options button[value="nova"]'));
  await typeInput(inputFor("New session prompt")!, "Edited prompt");
  await submit(editForm());
  expect(chatRoot().querySelector('[role="alert"]')?.textContent).toBe("Save failed");
  expect((inputFor("New session prompt") as HTMLTextAreaElement).value).toBe("Edited prompt");
  fail = false;
  await submit(editForm());
  expect(editForm()).toBeNull();
  expect(chatRoot().querySelector(".stelis-chat-title strong")?.textContent).toBe("Renamed");
  expect(chatRoot().querySelectorAll(".stelis-chat-bot-row")).toHaveLength(1);
  expect(saved).toMatchObject({
    id: "bot-Saved",
    name: "Renamed",
    avatar: "nova",
    newSessionPrompt: "Edited prompt",
    withinMs: 12345,
  });
  expect(saved.config.extra).toEqual({ tone: "detailed" });
  expect(chatRoot().querySelector('[role="log"]')?.textContent).toContain("Existing reply");
  expect(
    (chatRoot().querySelector(".stelis-chat-compose textarea") as HTMLTextAreaElement).value,
  ).toBe("Unsent draft");
  expect(chatRoot().querySelector(".stelis-chat-toolbar img")?.getAttribute("src")).toBe(
    botAvatarUrl("nova"),
  );
  await click(botSettings());
  await typeInput(inputFor("New session prompt")!, "Discard this");
  await click(buttons("Cancel"));
  expect(saved.newSessionPrompt).toBe("Edited prompt");
  saved = {
    ...saved,
    name: "Remote name",
    version: 3,
    avatar: "cloud",
    newSessionPrompt: "Remote edit",
  };
  await act(async () => {
    MockEventSource.last.deliver({ ...envelope(4, "stelis.DynamicBotUpdated", saved), version: 3 });
  });
  await settle();
  expect(chatRoot().querySelector(".stelis-chat-title strong")?.textContent).toBe("Remote name");
  expect(chatRoot().querySelectorAll(".stelis-chat-bot-row")).toHaveLength(1);
  expect(chatRoot().querySelector(".stelis-chat-toolbar img")?.getAttribute("src")).toBe(
    botAvatarUrl("cloud"),
  );
  await click(botSettings());
  expect((inputFor("New session prompt") as HTMLTextAreaElement).value).toBe("Remote edit");
});

test("waits for history replay before sending to an API-discovered bot", async () => {
  const fetch = mockApi();
  const original = fetch.getMockImplementation()!;
  fetch.mockImplementation(async (url, options) =>
    url.endsWith("/api/bots") && options?.method === "GET"
      ? json({
          bots: [{ id: "bot-Saved", name: "Saved", template: "claude", config: {}, version: 1 }],
        })
      : original(url, options),
  );
  await render();
  await click(chatRoot().querySelector(".stelis-chat-bot-row"));
  await typeInput(chatRoot().querySelector(".stelis-chat-compose textarea")!, "Hello");
  await submit(chatRoot().querySelector(".stelis-chat-compose"));
  expect(
    fetch.mock.calls.filter(
      ([url, options]) => url.endsWith("/api/bots/bot-Saved/chats") && options?.method === "POST",
    ),
  ).toHaveLength(0);
  await act(async () => {
    MockEventSource.last.deliver(
      envelope(1, "stelis.DynamicBotCreated", {
        id: "bot-Saved",
        name: "Saved",
        template: "claude",
        config: {},
      }),
      envelope(2, "stelis.ChatOpened", {
        chatId: "existing",
        bot: "bot-Saved",
      }),
    );
    MockEventSource.last.caughtUp();
  });
  await settle();
  await submit(chatRoot().querySelector(".stelis-chat-compose"));
  expect(
    fetch.mock.calls.some(
      ([url, options]) =>
        url.endsWith("/api/chats/existing/messages") && options?.method === "POST",
    ),
  ).toBe(true);
  expect(fetch.mock.calls.some(([url]) => url.endsWith("/api/bots/bot-Saved/chats"))).toBe(false);
});

test("saves the editor's original version and preserves input on a stale-save conflict", async () => {
  const fetch = mockApi();
  const original = fetch.getMockImplementation()!;
  let saved = {
    id: "bot-Saved",
    name: "Saved",
    template: "claude",
    config: {},
    avatar: "mint",
    version: 1,
  };
  fetch.mockImplementation(async (url, options) => {
    if (url.endsWith("/api/bots") && options?.method === "GET") return json({ bots: [saved] });
    if (url.endsWith("/api/bots/bot-Saved") && options?.method === "PUT") {
      const input = JSON.parse(String(options.body));
      if (input.version !== saved.version)
        return json(
          {
            error: { code: "bot_update_conflict", message: "Settings changed. Reopen the editor." },
          },
          409,
        );
      saved = { ...input, id: saved.id, version: saved.version + 1 };
      return json(saved);
    }
    return original(url, options);
  });
  await render();
  await act(async () => {
    MockEventSource.last.deliver({ ...envelope(1, "stelis.DynamicBotCreated", saved), version: 1 });
    MockEventSource.last.caughtUp();
  });
  await settle();
  await click(chatRoot().querySelector(".stelis-chat-bot-row"));
  await click(botSettings());
  await typeInput(inputFor("New session prompt")!, "My unsaved prompt");
  saved = { ...saved, avatar: "cloud", version: 2 };
  await act(async () => {
    MockEventSource.last.deliver({ ...envelope(2, "stelis.DynamicBotUpdated", saved), version: 2 });
  });
  await settle();
  await submit(chatRoot().querySelector('form[aria-label="Settings"]'));
  expect(chatRoot().querySelector('[role="alert"]')?.textContent).toContain("Settings changed");
  expect((inputFor("New session prompt") as HTMLTextAreaElement).value).toBe("My unsaved prompt");
  expect(saved).toMatchObject({ avatar: "cloud", version: 2 });
  await click(buttons("Cancel"));
  await click(botSettings());
  await submit(chatRoot().querySelector('form[aria-label="Settings"]'));
  const saves = fetch.mock.calls.filter(([, options]) => options?.method === "PUT");
  expect(saves.map(([, options]) => JSON.parse(String(options!.body)).version)).toEqual([1, 2]);
  expect(saved).toMatchObject({ avatar: "cloud", version: 3 });
  for (const [url, options] of fetch.mock.calls) {
    if (url.endsWith("/preview"))
      expect(JSON.parse(String(options?.body))).not.toHaveProperty("version");
  }
});

test("saved events supply the bot and conversation while app suggestions prepare drafts", async () => {
  const fetch = mockApi();
  const original = fetch.getMockImplementation()!;
  let saved = {
    id: "saved-chef-id",
    name: "My chef",
    template: "claude",
    config: {},
    avatar: "orbit",
    version: 1,
  };
  let persisted = false;
  fetch.mockImplementation(async (url, options) =>
    url.endsWith("/api/bots") && options?.method === "GET"
      ? json({ bots: persisted ? [saved] : [] })
      : original(url, options),
  );
  mounted = await mount(
    <StelisProvider url="http://stelis.test">
      <Chat
        dynamicBots
        open
        suggestions={[{ label: "Check pantry", content: "Check my pantry" }]}
      />
    </StelisProvider>,
  );
  await settle();
  expect(chatRoot().querySelectorAll(".stelis-chat-bot-row")).toHaveLength(0);
  persisted = true;
  await act(async () => {
    MockEventSource.last.deliver(
      { ...envelope(1, "stelis.DynamicBotCreated", saved), version: 1 },
      envelope(2, "stelis.ChatOpened", {
        chatId: "book",
        bot: saved.id,
      }),
      envelope(3, "stelis.ChatMessageSent", {
        chatId: "book",
        messageId: "reply",
        content: "Recipe saved",
      }),
    );
    MockEventSource.last.caughtUp();
  });
  await settle();
  expect(chatRoot().querySelectorAll(".stelis-chat-bot-row")).toHaveLength(1);
  await click(chatRoot().querySelector(".stelis-chat-bot-row"));
  expect(chatRoot().querySelector(".stelis-chat-title strong")?.textContent).toBe("My chef");
  expect(chatRoot().querySelector(".stelis-chat-toolbar img")?.getAttribute("src")).toBe(
    botAvatarUrl("orbit"),
  );
  expect(chatRoot().querySelector('[role="log"]')?.textContent).toContain("Recipe saved");
  await click(buttons("Check pantry"));
  expect(
    (chatRoot().querySelector(".stelis-chat-compose textarea") as HTMLTextAreaElement).value,
  ).toBe("Check my pantry");
  await submit(chatRoot().querySelector(".stelis-chat-compose"));
  expect(
    fetch.mock.calls.some(
      ([url, options]) =>
        url.endsWith("/api/chats/book/messages") &&
        options?.method === "POST" &&
        JSON.parse(String(options.body)).content === "Check my pantry",
    ),
  ).toBe(true);
  expect(fetch.mock.calls.some(([url]) => url.endsWith(`/api/bots/${saved.id}/chats`))).toBe(false);
  await click(botSettings());
  expect((nameInput() as HTMLInputElement).value).toBe("My chef");
  await click(buttons("Cancel"));
  saved = { ...saved, name: "Renamed chef", avatar: "nova", version: 2 };
  await act(async () => {
    MockEventSource.last.deliver({ ...envelope(4, "stelis.DynamicBotUpdated", saved), version: 2 });
  });
  await settle();
  expect(chatRoot().querySelectorAll(".stelis-chat-bot-row")).toHaveLength(1);
  expect(chatRoot().querySelector(".stelis-chat-title strong")?.textContent).toBe("Renamed chef");
  expect(chatRoot().querySelector(".stelis-chat-toolbar img")?.getAttribute("src")).toBe(
    botAvatarUrl("nova"),
  );
});

const triggerSection = () => chatRoot().querySelector('section[aria-label="Triggers"]')!;
const triggerRows = () => [...triggerSection().querySelectorAll(".stelis-chat-trigger")];
const sentenceText = (row: Element) =>
  row.querySelector(".stelis-chat-trigger-sentence")!.textContent;
const panelButton = (text: string) =>
  [...triggerSection().querySelectorAll("button")].find(
    (node) => (node.getAttribute("aria-label") ?? node.textContent) === text,
  ) as HTMLButtonElement;
async function openSubmenu(text: string) {
  await settle(1);
  const trigger = menuItem(text)!;
  await act(async () => (trigger as HTMLElement).focus());
  await press(trigger, "ArrowRight");
  await settle(1);
}
async function addFromTemplate(title: string) {
  await click(panelButton("Add trigger"));
  await openSubmenu("From templates");
  await clickMenuItem(title);
}
const savedBots = [
  {
    id: "bot-watcher",
    name: "Watcher",
    template: "plain",
    config: {},
    avatar: "orbit",
    version: 1,
  },
  { id: "bot-relay", name: "Relay", template: "plain", config: {}, avatar: "nova", version: 2 },
];
async function renderSaved() {
  const fetch = mockApi();
  const original = fetch.getMockImplementation()!;
  fetch.mockImplementation(async (url, options) => {
    if (url.endsWith("/api/bots") && options?.method !== "POST") return json({ bots: savedBots });
    if (url.includes("/api/bots/") && options?.method === "PUT") {
      const input = JSON.parse(String(options.body));
      return json({
        ...input,
        id: url.slice(url.lastIndexOf("/") + 1),
        version: input.version + 1,
      });
    }
    return original(url, options);
  });
  await render();
  await act(async () => {
    MockEventSource.last.deliver(
      ...savedBots.map((bot, index) => ({
        ...envelope(index + 1, "stelis.DynamicBotCreated", bot),
        version: 1,
      })),
    );
    MockEventSource.last.caughtUp();
  });
  await settle();
  await click(
    [...chatRoot().querySelectorAll(".stelis-chat-bot-row")].find((row) =>
      row.textContent?.includes("Relay"),
    ) ?? null,
  );
  await click(botSettings());
  await click(menu("Triggers"));
  await settle();
  return fetch;
}
const triggerPuts = (fetch: ReturnType<typeof vi.fn>) =>
  fetch.mock.calls
    .filter(([url, options]) => url.endsWith("/api/triggers") && options?.method === "PUT")
    .map(([, options]) => JSON.parse(String(options!.body)));

test("a new bot has no triggers panel until it is saved", async () => {
  mockApi();
  await render();
  await click(buttons("New bot"));
  await click(menu("Triggers"));
  expect(triggerSection().querySelector('[role="status"]')?.textContent).toBe(
    "Save the bot first, then add its triggers here.",
  );
  expect(panelButton("Add trigger")).toBeUndefined();
  expect(triggerRows()).toHaveLength(0);
});

test("a saved bot's panel shows the triggers mentioning it and saves the slice in place with its own version", async () => {
  const fetch = await renderSaved();
  expect(triggerRows().map(sentenceText)).toEqual([
    "On stelis.ChatMessageSent event, where bot is @Watcher, send a message to @Relay with content is {{payload.content}}",
  ]);
  expect(triggerRows()[0]!.querySelector('[aria-label="Bot"]')).toBeNull();
  expect(panelButton("Save changes").disabled).toBe(true);

  await menuAction(triggerRows()[0]!, "Edit");
  await typeInput(control(triggerRows()[0]!, "content"), "Relay: {{payload.content}}");
  await click(control(triggerRows()[0]!, "Done"));
  expect(panelButton("Save changes").disabled).toBe(false);

  await addFromTemplate("Warm recipe added");
  const added = () => triggerRows()[1]!;
  expect(control(added(), "Bot").textContent).toBe("@Relay");
  expect(control(added(), "content").value).toBe("Warm {{payload.title}}");
  await click(panelButton("Save changes"));
  await settle();
  expect(triggerSection().querySelector('[role="alert"]')?.textContent).toBe(
    "Each filter needs a field and a value.",
  );
  expect(triggerPuts(fetch)).toEqual([]);
  await pick([...added().querySelectorAll('[aria-label="Value"]')][0]!, "warm");
  await click(panelButton("Save changes"));
  await settle();
  expect(triggerPuts(fetch)).toEqual([
    {
      triggers: [
        {
          ...relayTrigger,
          dispatch: {
            ...relayTrigger.dispatch,
            payload: { ...relayTrigger.dispatch.payload, content: "Relay: {{payload.content}}" },
          },
        },
        importTrigger,
        watcherTrigger,
        {
          on: { kind: "event", type: "RecipeAdded", where: { mood: "warm", servings: 4 } },
          dispatch: {
            type: "stelis.SendChatMessage",
            payload: {
              bot: "bot-relay",
              content: "Warm {{payload.title}}",
            },
          },
        },
      ],
      version: 3,
    },
  ]);
  expect(panelButton("Save changes").disabled).toBe(true);
  expect(triggerRows()).toHaveLength(2);

  await menuAction(triggerRows()[1]!, "Delete");
  await click(panelButton("Discard changes"));
  expect(triggerRows()).toHaveLength(2);

  await submit(chatRoot().querySelector('form[aria-label="Settings"]'));
  await settle();
  const botSaves = fetch.mock.calls.filter(
    ([url, options]) => url.endsWith("/api/bots/bot-relay") && options?.method === "PUT",
  );
  expect(botSaves).toHaveLength(1);
  expect(JSON.parse(String(botSaves[0]![1]!.body))).not.toHaveProperty("triggers");
  expect(triggerPuts(fetch)).toHaveLength(1);
});

test("a bot saved after the editor was closed still joins the list", async () => {
  const api = mockApi();
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, options?: RequestInit) => {
      if (url.endsWith("/api/bots") && options?.method === "POST") await held;
      return api(url, options);
    }),
  );
  mounted = await mount(
    <StelisProvider url="http://stelis.test">
      <Chat dynamicBots />
    </StelisProvider>,
  );
  await act(async () => MockEventSource.last.caughtUp());
  await click(chatRoot().querySelector(".stelis-chat-launcher"));
  await settle();
  await click(buttons("New bot"));
  await typeInput(nameInput(), "Closer");
  await submit(form());
  await click(
    chatRoot().querySelector(
      '.stelis-chat-workspace .stelis-chat-toolbar [aria-label="close chat"]',
    ),
  );
  await act(async () => release());
  await settle();
  await click(chatRoot().querySelector(".stelis-chat-launcher"));
  await settle();
  expect(chatRoot().querySelector(".stelis-chat-bot-row")?.textContent).toContain("Closer");
});
