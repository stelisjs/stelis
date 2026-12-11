// @vitest-environment happy-dom

import {
  chatRoot,
  create,
  createMenuItem,
  disclose,
  disclosureSummary,
  hasDisclosure,
  pickFromMenu,
  promptInput,
} from "./chat-test-root.js";
import { Storage } from "happy-dom";
import { act } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import {
  MockWebSocket,
  envelope,
} from "../../../test/helpers/mock-web-socket.js";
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
import { CHAT_BOT_AVATARS } from "../chat-bot-avatars.js";
import { bodyColor } from "../squishmoji/color.js";
import {
  done,
  json,
  payloads,
  rejected,
  systemRequest,
} from "./system-fetch.js";

let mounted: Mounted | undefined;
beforeEach(() => {
  MockWebSocket.install();
  vi.stubGlobal("localStorage", new Storage());
});
afterEach(async () => {
  await mounted?.unmount();
  mounted = undefined;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
const is = (type: string, url: unknown, options?: RequestInit) =>
  systemRequest(url, options)?.type === type;
const templates = [
  {
    name: "claude",
    prompt: "Help with the research",
    configurable: {
      type: "object",
      properties: {
        model: {
          type: "string",
          enum: ["sonnet", "opus"],
          default: "sonnet",
          title: "Model",
        },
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
    prompt: "Help",
    configurable: {
      type: "object",
      properties: { instructions: { type: "string", default: "Help" } },
    },
  },
];

const avatarIn = (selector: string) => {
  const color = chatRoot()
    .querySelector(`${selector} svg path`)
    ?.getAttribute("fill");
  return CHAT_BOT_AVATARS.find(({ face }) => bodyColor(face.seed) === color)
    ?.id;
};
const buttons = (text: string) =>
  [...chatRoot().querySelectorAll("button")].find(
    (node) => (node.getAttribute("aria-label") ?? node.textContent) === text,
  ) ?? null;
const inputFor = (text: string) => {
  const label = [...chatRoot().querySelectorAll("label")].find(
    (node) => node.textContent === text,
  )!;
  return label.htmlFor
    ? chatRoot().getElementById(label.htmlFor)
    : label.querySelector("input");
};
const form = () => chatRoot().querySelector('form[aria-label="New bot"]');
const botSettings = () =>
  chatRoot().querySelector(
    '.stelis-chat-toolbar button[aria-label="Settings"]',
  );
const nameInput = () => inputFor("Bot");
async function chooseTemplate(name: string) {
  await click(inputFor("Template"));
  await click(
    [...chatRoot().querySelectorAll('[role="option"]')].find(
      (node) => node.textContent === name,
    )!,
  );
}
async function render() {
  mounted = await mount(
    <StelisProvider url="http://stelis.test">
      <Chat dynamicBots open />
    </StelisProvider>,
  );
}

function mockApi(names: string[] = []) {
  const fetch = vi.fn(async (url: string, options?: RequestInit) => {
    const request = systemRequest(url, options);
    switch (request?.type) {
      case "stelis.ListDynamicBotTemplates":
        return json({ templates });
      case "stelis.CreateDynamicBot": {
        const name = String(request.payload.name);
        names.push(name);
        return done({ ...request.payload, id: `bot-${name}`, version: 1 });
      }
      case "stelis.ListBots":
        return json({
          bots: names.map((name) => ({ id: `bot-${name}`, name })),
        });
      case "stelis.OpenChannel":
        return done({ channelId: "chat" });
    }
    return request?.kind === "command" ? done() : json({});
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

test("creates a bot with schema defaults and edited typed settings, then receives live replies", async () => {
  const fetch = mockApi();
  await render();
  await act(async () => MockWebSocket.last.caughtUp());
  await settle();
  await create("New bot");
  expect(chatRoot().activeElement).toBe(nameInput());
  expect(chatRoot().querySelector(".stelis-chat-avatar-options")).toBeNull();
  expect(
    chatRoot().querySelectorAll(".stelis-chat-avatar-trigger svg"),
  ).toHaveLength(1);
  await click(chatRoot().querySelector(".stelis-chat-avatar-trigger"));
  const avatars = chatRoot().querySelectorAll(
    ".stelis-chat-avatar-options button",
  );
  expect(avatars).toHaveLength(CHAT_BOT_AVATARS.length);
  expect(
    chatRoot().querySelectorAll(
      '.stelis-chat-avatar-options [aria-pressed="true"]',
    ),
  ).toHaveLength(1);
  expect(
    new Set(CHAT_BOT_AVATARS.map(({ face }) => bodyColor(face.seed))).size,
  ).toBe(CHAT_BOT_AVATARS.length);
  await click(avatars[19]!);
  expect(chatRoot().querySelector(".stelis-chat-avatar-options")).toBeNull();
  expect(avatarIn(".stelis-chat-avatar-trigger")).toBe("curious-lion");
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
  expect(payloads(fetch, "stelis.CreateDynamicBot")[0]).toEqual({
    name: "Researcher",
    avatar: "curious-lion",
    prompt: "Help with the research",
    template: "claude",
    config: {
      model: "opus",
      allowedTools: ["Read", "WebSearch"],
      count: 2,
      enabled: false,
      extra: { tone: "brief" },
    },
    plugins: [],
  });
  expect(form()).toBeNull();
  expect(
    chatRoot().querySelector('.stelis-chat-bot-row[aria-current="true"] strong')
      ?.textContent,
  ).toBe("Researcher");
  await typeInput(
    chatRoot().querySelector(".stelis-chat-compose textarea")!,
    "Hello",
  );
  await submit(chatRoot().querySelector(".stelis-chat-compose"));
  expect(payloads(fetch, "stelis.OpenChannel")).toEqual([
    { bot: "bot-Researcher" },
  ]);
  await act(async () => {
    MockWebSocket.last.deliver(
      envelope(1, "stelis.DynamicBotCreated", {
        id: "bot-Researcher",
        name: "Researcher",
        template: "claude",
        config: {},
      }),
      envelope(2, "stelis.ChannelOpened", {
        channelId: "chat",
        name: "bot-Researcher",
        bots: [{ bot: "bot-Researcher", notify: "all" }],
        direct: true,
      }),
      envelope(3, "stelis.ChannelMessageReceived", {
        channelId: "chat",
        messageId: "m1",
        content: "Hello",
        mentions: [],
      }),
      envelope(4, "stelis.ChannelMessageSent", {
        channelId: "chat",
        authorId: "bot-Researcher",
        messageId: "m2",
        content: "Ready to help",
        mentions: [],
      }),
    );
    MockWebSocket.last.caughtUp();
  });
  await settle();
  expect(chatRoot().querySelector('[role="log"]')?.textContent).toContain(
    "Ready to help",
  );
  expect(chatRoot().querySelectorAll(".stelis-chat-bot-row")).toHaveLength(1);
});

test("restores existing bots and conversations from replay without showing unavailable bots", async () => {
  mockApi(["Saved"]);
  await render();
  await act(async () => {
    MockWebSocket.last.deliver(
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
      envelope(3, "stelis.ChannelOpened", {
        channelId: "saved-chat",
        name: "bot-Saved",
        bots: [{ bot: "bot-Saved", notify: "all" }],
        direct: true,
      }),
      envelope(4, "stelis.ChannelMessageSent", {
        channelId: "saved-chat",
        authorId: "bot-Saved",
        messageId: "reply",
        content: "Saved reply",
        mentions: [],
      }),
    );
    MockWebSocket.last.caughtUp();
  });
  await settle();
  expect(chatRoot().querySelectorAll(".stelis-chat-bot-row")).toHaveLength(1);
  await click(chatRoot().querySelector(".stelis-chat-bot-row"));
  expect(chatRoot().querySelector('[role="log"]')?.textContent).toContain(
    "Saved reply",
  );
});

test("switching templates resets settings; cancel makes no write", async () => {
  const fetch = mockApi();
  await render();
  await create("New bot");
  await typeInput(nameInput(), "Notes");
  await chooseTemplate("plain");
  expect(inputFor("Template")?.textContent).toBe("plain");
  expect(inputFor("Instructions")).toBeDefined();
  await submit(form());
  expect(payloads(fetch, "stelis.CreateDynamicBot")[0]?.config).toEqual({
    instructions: "Help",
  });
  await create("New bot");
  await click(buttons("Cancel"));
  expect(form()).toBeNull();
  expect(payloads(fetch, "stelis.CreateDynamicBot")).toHaveLength(1);
});

test("the editor's back button returns to the conversation and its close button closes the chat", async () => {
  mockApi();
  const onOpenChange = vi.fn();
  mounted = await mount(
    <StelisProvider url="http://stelis.test">
      <Chat dynamicBots open onOpenChange={onOpenChange} />
    </StelisProvider>,
  );
  await create("New bot");
  expect(form()).not.toBeNull();
  await click(buttons("Back"));
  expect(form()).toBeNull();
  expect(onOpenChange).not.toHaveBeenCalled();
  await create("New bot");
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
              details: [
                { path: ["model"], message: "Choose an available model." },
              ],
            },
          },
          400,
        )
      : original(url, options),
  );
  await render();
  await create("New bot");
  await typeInput(nameInput(), "Kept");
  await typeInput(
    form()!.querySelector(".stelis-chat-config-json")!,
    "bad json",
  );
  await submit(form());
  expect(payloads(fetch, "stelis.CreateDynamicBot")).toHaveLength(0);
  expect(chatRoot().querySelector('[role="alert"]')?.textContent).toBe(
    "Check the highlighted settings.",
  );
  await typeInput(form()!.querySelector(".stelis-chat-config-json")!, "{}");
  await submit(form());
  expect(chatRoot().querySelector('[role="alert"]')?.textContent).toBe(
    "Invalid model.",
  );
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
    json(is("stelis.ListBots", url) ? { bots: [] } : { templates: [] }),
  );
  await click(buttons("Retry"));
  expect(chatRoot().querySelector('[role="alert"]')).toBeNull();
  await click(buttons("Create"));
  expect(createMenuItem("New bot")).toBeNull();
  expect(createMenuItem("New channel")).not.toBeNull();
});

test("a template whose required settings have no default creates no bot until they are chosen", async () => {
  const fetch = mockApi();
  const original = fetch.getMockImplementation()!;
  fetch.mockImplementation(async (url, options) =>
    is("stelis.ListDynamicBotTemplates", url, options)
      ? json({
          templates: [
            {
              name: "claude",
              prompt: "Help",
              configurable: {
                type: "object",
                properties: {
                  model: {
                    type: "string",
                    enum: ["sonnet", "opus"],
                    title: "Model",
                  },
                  effort: {
                    type: "string",
                    enum: ["low", "high"],
                    title: "Effort",
                  },
                },
                required: ["model", "effort"],
              },
            },
          ],
        })
      : original(url, options),
  );
  await render();
  await create("New bot");
  await typeInput(nameInput(), "Scout");
  await submit(form());
  expect(payloads(fetch, "stelis.CreateDynamicBot")).toEqual([]);
  expect(chatRoot().querySelector('[role="alert"]')?.textContent).toBe(
    "Check the highlighted settings.",
  );
  expect(chatRoot().textContent).toContain("Choose one.");

  expect(inputFor("Model")!.textContent).toBe("Choose…");
  await pickFromMenu(inputFor("Model")!, "opus");
  await pickFromMenu(inputFor("Model")!, "low", "Effort");
  expect(inputFor("Model")!.textContent).toBe("opuslow");
  await submit(form());
  expect(payloads(fetch, "stelis.CreateDynamicBot")).toMatchObject([
    { name: "Scout", config: { model: "opus", effort: "low" } },
  ]);
});

test("assigns a random avatar once per new form and preserves it while changing settings", async () => {
  mockApi();
  vi.spyOn(Math, "random").mockReturnValue(0.999);
  await render();
  await create("New bot");
  const selected = () =>
    (
      chatRoot().querySelector(
        ".stelis-chat-avatar-trigger",
      ) as HTMLButtonElement
    ).value;
  expect(selected()).toBe(CHAT_BOT_AVATARS.at(-1)!.id);
  const trigger = chatRoot().querySelector(
    ".stelis-chat-avatar-trigger",
  ) as HTMLButtonElement;
  await click(trigger);
  expect(trigger.getAttribute("aria-expanded")).toBe("true");
  await press(trigger, "Escape");
  expect(trigger.getAttribute("aria-expanded")).toBe("false");
  expect(
    chatRoot().querySelector(".stelis-chat-panel")?.hasAttribute("data-open"),
  ).toBe(true);
  await click(trigger);
  await settle(1);
  await click(nameInput());
  expect(trigger.getAttribute("aria-expanded")).toBe("false");
  await click(trigger);
  await click(
    chatRoot().querySelector(
      '.stelis-chat-avatar-options button[value="amazed-pebble"]',
    ),
  );
  expect(trigger.getAttribute("aria-expanded")).toBe("false");
  expect(selected()).toBe("amazed-pebble");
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
  await create("New bot");
  expect(selected()).toBe("amazed-pebble");
});

test("edits the current bot with saved settings, retains drafts, and applies remote updates", async () => {
  const fetch = mockApi(["Saved"]);
  const original = fetch.getMockImplementation()!;
  let saved = {
    id: "bot-Saved",
    name: "Saved",
    template: "claude",
    version: 1,
    avatar: "excited-flower",
    config: {
      model: "opus",
      count: 7,
      enabled: false,
      allowedTools: ["WebSearch"],
      extra: { tone: "detailed" },
    },
    prompt: "Saved prompt",
  };
  let fail = true;
  fetch.mockImplementation(async (url, options) => {
    const request = systemRequest(url, options);
    if (
      request?.type === "stelis.UpdateDynamicBot" &&
      request.payload.id === "bot-Saved"
    ) {
      if (fail) {
        return rejected("Save failed");
      }
      const input = request.payload as typeof saved;
      expect(input.version).toBe(saved.version);
      saved = { ...input, id: saved.id, version: saved.version + 1 };
      return done(saved);
    }
    if (request?.type === "stelis.ListBots") {
      return json({ bots: [saved] });
    }
    return original(url, options);
  });
  await render();
  await act(async () => {
    MockWebSocket.last.deliver(
      envelope(1, "stelis.DynamicBotCreated", saved),
      envelope(2, "stelis.ChannelOpened", {
        channelId: "existing",
        name: "bot-Saved",
        bots: [{ bot: "bot-Saved", notify: "all" }],
        direct: true,
      }),
      envelope(3, "stelis.ChannelMessageSent", {
        channelId: "existing",
        authorId: "bot-Saved",
        messageId: "reply",
        content: "Existing reply",
        mentions: [],
      }),
    );
    MockWebSocket.last.caughtUp();
  });
  await settle();
  await click(chatRoot().querySelector(".stelis-chat-bot-row"));
  await typeInput(
    chatRoot().querySelector(".stelis-chat-compose textarea")!,
    "Unsent draft",
  );
  await click(botSettings());
  const editForm = () =>
    chatRoot().querySelector('form[aria-label="Settings"]');
  expect(editForm()).not.toBeNull();
  expect(
    chatRoot()
      .querySelector(".stelis-chat-bot-row")!
      .getAttribute("aria-current"),
  ).toBe("true");
  expect((nameInput() as HTMLInputElement).readOnly).toBe(false);
  await typeInput(nameInput(), "Renamed");
  expect((await promptInput()).value).toBe("Saved prompt");
  expect((inputFor("Extra") as HTMLTextAreaElement).value).toContain(
    '"detailed"',
  );
  expect(
    (
      chatRoot().querySelector(
        ".stelis-chat-avatar-trigger",
      ) as HTMLButtonElement
    ).value,
  ).toBe("excited-flower");
  await click(chatRoot().querySelector(".stelis-chat-avatar-trigger"));
  await click(
    chatRoot().querySelector(
      '.stelis-chat-avatar-options button[value="proud-square"]',
    ),
  );
  await typeInput(await promptInput(), "Edited prompt");
  await submit(editForm());
  expect(chatRoot().querySelector('[role="alert"]')?.textContent).toBe(
    "Save failed",
  );
  expect((await promptInput()).value).toBe("Edited prompt");
  fail = false;
  await submit(editForm());
  expect(editForm()).not.toBeNull();
  expect(chatRoot().querySelector('[role="alert"]')).toBeNull();
  expect(
    chatRoot().querySelector('.stelis-chat-bot-row[aria-current="true"] strong')
      ?.textContent,
  ).toBe("Renamed");
  expect(chatRoot().querySelectorAll(".stelis-chat-bot-row")).toHaveLength(1);
  expect(saved).toMatchObject({
    id: "bot-Saved",
    name: "Renamed",
    avatar: "proud-square",
    prompt: "Edited prompt",
  });
  expect(saved.config.extra).toEqual({ tone: "detailed" });
  expect(chatRoot().querySelector('[role="log"]')?.textContent).toContain(
    "Existing reply",
  );
  expect(
    (
      chatRoot().querySelector(
        ".stelis-chat-compose textarea",
      ) as HTMLTextAreaElement
    ).value,
  ).toBe("Unsent draft");
  expect(avatarIn('.stelis-chat-bot-row[aria-current="true"]')).toBe(
    "proud-square",
  );
  await typeInput(await promptInput(), "Kept on close");
  await click(buttons("Close settings"));
  await settle();
  expect(editForm()).toBeNull();
  expect(saved).toMatchObject({ prompt: "Kept on close", version: 3 });
  saved = {
    ...saved,
    name: "Remote name",
    version: 4,
    avatar: "suspicious-drop",
    prompt: "Remote edit",
  };
  await act(async () => {
    MockWebSocket.last.deliver({
      ...envelope(4, "stelis.DynamicBotUpdated", saved),
      version: 4,
    });
  });
  await settle();
  expect(
    chatRoot().querySelector('.stelis-chat-bot-row[aria-current="true"] strong')
      ?.textContent,
  ).toBe("Remote name");
  expect(chatRoot().querySelectorAll(".stelis-chat-bot-row")).toHaveLength(1);
  expect(avatarIn('.stelis-chat-bot-row[aria-current="true"]')).toBe(
    "suspicious-drop",
  );
  await click(botSettings());
  expect((await promptInput()).value).toBe("Remote edit");
});

test("waits for history replay before sending to an API-discovered bot", async () => {
  const fetch = mockApi();
  const original = fetch.getMockImplementation()!;
  fetch.mockImplementation(async (url, options) =>
    is("stelis.ListBots", url, options)
      ? json({
          bots: [
            {
              id: "bot-Saved",
              name: "Saved",
              template: "claude",
              config: {},
              version: 1,
            },
          ],
        })
      : original(url, options),
  );
  await render();
  await click(chatRoot().querySelector(".stelis-chat-bot-row"));
  await typeInput(
    chatRoot().querySelector(".stelis-chat-compose textarea")!,
    "Hello",
  );
  await submit(chatRoot().querySelector(".stelis-chat-compose"));
  expect(payloads(fetch, "stelis.OpenChannel")).toHaveLength(0);
  await act(async () => {
    MockWebSocket.last.deliver(
      envelope(1, "stelis.DynamicBotCreated", {
        id: "bot-Saved",
        name: "Saved",
        template: "claude",
        config: {},
      }),
      envelope(2, "stelis.ChannelOpened", {
        channelId: "existing",
        name: "bot-Saved",
        bots: [{ bot: "bot-Saved", notify: "all" }],
        direct: true,
      }),
    );
    MockWebSocket.last.caughtUp();
  });
  await settle();
  await submit(chatRoot().querySelector(".stelis-chat-compose"));
  expect(payloads(fetch, "stelis.SendChannelMessage")).toEqual([
    expect.objectContaining({
      bot: "bot-Saved",
      channelId: "existing",
      content: "Hello",
    }),
  ]);
  expect(payloads(fetch, "stelis.OpenChannel")).toHaveLength(0);
});

test("saves the editor's original version and preserves input on a stale-save conflict", async () => {
  const fetch = mockApi();
  const original = fetch.getMockImplementation()!;
  let saved = {
    id: "bot-Saved",
    name: "Saved",
    template: "claude",
    config: {},
    avatar: "excited-flower",
    version: 1,
  };
  fetch.mockImplementation(async (url, options) => {
    const request = systemRequest(url, options);
    if (request?.type === "stelis.ListBots") {
      return json({ bots: [saved] });
    }
    if (
      request?.type === "stelis.UpdateDynamicBot" &&
      request.payload.id === "bot-Saved"
    ) {
      const input = request.payload as typeof saved;
      if (input.version !== saved.version) {
        return rejected("Settings changed. Reopen the editor.");
      }
      saved = { ...input, id: saved.id, version: saved.version + 1 };
      return done(saved);
    }
    return original(url, options);
  });
  await render();
  await act(async () => {
    MockWebSocket.last.deliver({
      ...envelope(1, "stelis.DynamicBotCreated", saved),
      version: 1,
    });
    MockWebSocket.last.caughtUp();
  });
  await settle();
  await click(chatRoot().querySelector(".stelis-chat-bot-row"));
  await click(botSettings());
  await typeInput(await promptInput(), "My unsaved prompt");
  saved = { ...saved, avatar: "suspicious-drop", version: 2 };
  await act(async () => {
    MockWebSocket.last.deliver({
      ...envelope(2, "stelis.DynamicBotUpdated", saved),
      version: 2,
    });
  });
  await settle();
  await submit(chatRoot().querySelector('form[aria-label="Settings"]'));
  expect(chatRoot().querySelector('[role="alert"]')?.textContent).toContain(
    "Settings changed",
  );
  expect((await promptInput()).value).toBe("My unsaved prompt");
  expect(saved).toMatchObject({ avatar: "suspicious-drop", version: 2 });
  await click(botSettings());
  await settle();
  expect(chatRoot().querySelector('form[aria-label="Settings"]')).toBeNull();
  await click(botSettings());
  await typeInput(await promptInput(), "My unsaved prompt");
  await submit(chatRoot().querySelector('form[aria-label="Settings"]'));
  const saves = payloads(fetch, "stelis.UpdateDynamicBot");
  expect(saves.map((payload) => payload.version)).toEqual([1, 2]);
  expect(saved).toMatchObject({ avatar: "suspicious-drop", version: 3 });
});

test("saved events supply the bot and conversation while app suggestions prepare drafts", async () => {
  const fetch = mockApi();
  const original = fetch.getMockImplementation()!;
  let saved = {
    id: "saved-chef-id",
    name: "My chef",
    template: "claude",
    config: {},
    avatar: "amazed-pebble",
    version: 1,
  };
  let persisted = false;
  fetch.mockImplementation(async (url, options) =>
    is("stelis.ListBots", url, options)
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
    MockWebSocket.last.deliver(
      { ...envelope(1, "stelis.DynamicBotCreated", saved), version: 1 },
      envelope(2, "stelis.ChannelOpened", {
        channelId: "book",
        name: saved.id,
        bots: [{ bot: saved.id, notify: "all" }],
        direct: true,
      }),
      envelope(3, "stelis.ChannelMessageSent", {
        channelId: "book",
        authorId: saved.id,
        messageId: "reply",
        content: "Recipe saved",
        mentions: [],
      }),
    );
    MockWebSocket.last.caughtUp();
  });
  await settle();
  expect(chatRoot().querySelectorAll(".stelis-chat-bot-row")).toHaveLength(1);
  await click(chatRoot().querySelector(".stelis-chat-bot-row"));
  expect(
    chatRoot().querySelector('.stelis-chat-bot-row[aria-current="true"] strong')
      ?.textContent,
  ).toBe("My chef");
  expect(avatarIn('.stelis-chat-bot-row[aria-current="true"]')).toBe(
    "amazed-pebble",
  );
  expect(chatRoot().querySelector('[role="log"]')?.textContent).toContain(
    "Recipe saved",
  );
  await click(buttons("Check pantry"));
  expect(
    (
      chatRoot().querySelector(
        ".stelis-chat-compose textarea",
      ) as HTMLTextAreaElement
    ).value,
  ).toBe("Check my pantry");
  await submit(chatRoot().querySelector(".stelis-chat-compose"));
  expect(payloads(fetch, "stelis.SendChannelMessage")).toContainEqual(
    expect.objectContaining({ channelId: "book", content: "Check my pantry" }),
  );
  expect(payloads(fetch, "stelis.OpenChannel")).toHaveLength(0);
  await click(botSettings());
  expect((nameInput() as HTMLInputElement).value).toBe("My chef");
  await click(buttons("Close settings"));
  saved = {
    ...saved,
    name: "Renamed chef",
    avatar: "proud-square",
    version: 2,
  };
  await act(async () => {
    MockWebSocket.last.deliver({
      ...envelope(4, "stelis.DynamicBotUpdated", saved),
      version: 2,
    });
  });
  await settle();
  expect(chatRoot().querySelectorAll(".stelis-chat-bot-row")).toHaveLength(1);
  expect(
    chatRoot().querySelector('.stelis-chat-bot-row[aria-current="true"] strong')
      ?.textContent,
  ).toBe("Renamed chef");
  expect(avatarIn('.stelis-chat-bot-row[aria-current="true"]')).toBe(
    "proud-square",
  );
});

test("a bot saved after the editor was closed still joins the list", async () => {
  const api = mockApi();
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, options?: RequestInit) => {
      if (is("stelis.CreateDynamicBot", url, options)) {
        await held;
      }
      return api(url, options);
    }),
  );
  mounted = await mount(
    <StelisProvider url="http://stelis.test">
      <Chat dynamicBots />
    </StelisProvider>,
  );
  await act(async () => MockWebSocket.last.caughtUp());
  await click(chatRoot().querySelector(".stelis-chat-launcher"));
  await settle();
  await create("New bot");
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
  expect(
    chatRoot().querySelector(".stelis-chat-bot-row")?.textContent,
  ).toContain("Closer");
});

const plugin = (name: string, tools: string[], description?: string) => ({
  name,
  description,
  tools,
  botTriggers: [] as string[],
  schema: null,
  values: {},
  configured: true,
});

function mockPlugins(plugins: ReturnType<typeof plugin>[], names?: string[]) {
  const fetch = mockApi(names);
  const original = fetch.getMockImplementation()!;
  fetch.mockImplementation(async (url, options) =>
    is("stelis.ListPlugins", url, options)
      ? json({ plugins })
      : original(url, options),
  );
  return fetch;
}

const pluginGroup = () =>
  chatRoot().querySelector('[role="group"][aria-label="Plugins"]');
const pluginLabel = (name: string) =>
  [...(pluginGroup()?.querySelectorAll("label") ?? [])].find(
    (label) => label.querySelector("strong")?.textContent === name,
  );
const pluginBox = (name: string) =>
  pluginLabel(name)?.querySelector('[role="checkbox"]') ?? null;
const tick = (name: string) =>
  click(pluginLabel(name)?.querySelector('input[type="checkbox"]') ?? null);

test("the new-bot form ticks every plugin that has a tool and sends the ones left ticked", async () => {
  const fetch = mockPlugins([
    plugin("catalogue", ["catalogue.SaveEntries"], "Lists that bots share"),
    plugin("discord", ["discord.Post"]),
    plugin("quiet", []),
  ]);
  await render();
  await act(async () => MockWebSocket.last.caughtUp());
  await settle();
  await create("New bot");
  await settle();
  expect(pluginGroup()).toBeNull();
  expect(disclosureSummary("Plugins")).toBe("2 enabled");
  await disclose("Plugins");
  expect(
    [...pluginGroup()!.querySelectorAll("strong")].map(
      (node) => node.textContent,
    ),
  ).toEqual(["catalogue", "discord"]);
  expect(pluginGroup()!.textContent).toContain("Lists that bots share");
  expect(pluginBox("catalogue")?.getAttribute("aria-checked")).toBe("true");
  expect(pluginBox("discord")?.getAttribute("aria-checked")).toBe("true");
  expect(form()!.textContent).not.toContain("Profile prompt");
  await typeInput(nameInput(), "Scout");
  await tick("discord");
  expect(disclosureSummary("Plugins")).toBe("1 enabled");
  await submit(form());
  expect(payloads(fetch, "stelis.CreateDynamicBot")[0]).toMatchObject({
    name: "Scout",
    plugins: ["catalogue"],
  });
});

test("editing a bot ticks the plugins it names", async () => {
  const fetch = mockPlugins(
    [
      plugin("catalogue", ["catalogue.Query"]),
      plugin("discord", ["discord.Post"]),
    ],
    ["Scout"],
  );
  const original = fetch.getMockImplementation()!;
  const saved = {
    id: "bot-Scout",
    name: "Scout",
    template: "claude",
    version: 1,
    config: {},
    plugins: ["discord"],
  };
  fetch.mockImplementation(async (url, options) => {
    const request = systemRequest(url, options);
    if (request?.type === "stelis.UpdateDynamicBot") {
      return done({ ...request.payload, version: 2 });
    }
    return original(url, options);
  });
  await render();
  await act(async () => {
    MockWebSocket.last.deliver(envelope(1, "stelis.DynamicBotCreated", saved));
    MockWebSocket.last.caughtUp();
  });
  await settle();
  await click(chatRoot().querySelector(".stelis-chat-bot-row"));
  await click(botSettings());
  await settle();
  await disclose("Plugins");
  expect(pluginBox("discord")?.getAttribute("aria-checked")).toBe("true");
  expect(pluginBox("catalogue")?.getAttribute("aria-checked")).toBe("false");
  await tick("discord");
  await tick("catalogue");
  await submit(chatRoot().querySelector('form[aria-label="Settings"]'));
  expect(payloads(fetch, "stelis.UpdateDynamicBot")[0]).toMatchObject({
    id: "bot-Scout",
    plugins: ["catalogue"],
  });
});

test("the form shows no plugin group when no plugin has a tool", async () => {
  mockPlugins([plugin("quiet", [])]);
  await render();
  await act(async () => MockWebSocket.last.caughtUp());
  await settle();
  await create("New bot");
  await settle();
  expect(form()).not.toBeNull();
  expect(hasDisclosure("Plugins")).toBe(false);
});

test("editing a bot lists its triggers, says why one does not fire, and removes one", async () => {
  const fetch = mockPlugins(
    [
      {
        ...plugin("database", ["database.Query"]),
        botTriggers: ["database.EntrySaved"],
      },
    ],
    ["Hunter"],
  );
  const bot = "bot-Hunter";
  await render();
  await act(async () => {
    MockWebSocket.last.deliver(
      envelope(1, "stelis.DynamicBotCreated", {
        id: bot,
        name: "Hunter",
        template: "claude",
        config: {},
        plugins: [],
      }),
    );
    MockWebSocket.last.deliver(
      envelope(2, "stelis.BotTriggerSet", {
        bot,
        name: "companies",
        on: { event: "database.EntrySaved", where: { table: "companies" } },
        message: "Add the jobs at each new company.",
      }),
    );
    MockWebSocket.last.deliver(
      envelope(3, "stelis.BotTriggerSet", {
        bot,
        name: "notes",
        on: { event: "Noted" },
        message: "Read the new notes.",
      }),
    );
    MockWebSocket.last.deliver(
      envelope(4, "stelis.BotTriggerPaused", { bot, name: "notes" }),
    );
    MockWebSocket.last.caughtUp();
  });
  await settle();
  await click(chatRoot().querySelector(".stelis-chat-bot-row"));
  await click(botSettings());
  await settle();

  const rows = () =>
    [...chatRoot().querySelectorAll(".stelis-chat-bot-triggers li")].map(
      (row) => row.textContent,
    );
  expect(rows()).toEqual(["database.EntrySaved (table: companies)", "Noted"]);

  await disclose("database.EntrySaved (table: companies)");
  await disclose("Noted");
  expect(rows()).toEqual([
    "database.EntrySaved (table: companies)companiesAdd the jobs at each new company.Fires no more: the bot does not use the plugin database, whose event this is.Remove",
    "NotednotesRead the new notes.Paused: it fired more than 10 times in an hour. Ask the bot to set it again.Remove",
  ]);

  await click(buttons("Remove companies"));
  expect(payloads(fetch, "stelis.RemoveBotTrigger")).toEqual([
    { bot, name: "companies" },
  ]);
});

test("the form of a bot without triggers shows no trigger group", async () => {
  mockPlugins([], ["Scout"]);
  await render();
  await act(async () => {
    MockWebSocket.last.deliver(
      envelope(1, "stelis.DynamicBotCreated", {
        id: "bot-Scout",
        name: "Scout",
        template: "claude",
        config: {},
      }),
    );
    MockWebSocket.last.caughtUp();
  });
  await settle();
  await click(chatRoot().querySelector(".stelis-chat-bot-row"));
  await click(botSettings());
  await settle();

  expect(
    chatRoot().querySelector('form[aria-label="Settings"]'),
  ).not.toBeNull();
  expect(chatRoot().querySelector(".stelis-chat-bot-triggers")).toBeNull();
});

const serverBox = (name: string) =>
  [...chatRoot().querySelectorAll('[role="group"][aria-label="Servers"] label')]
    .find((label) => label.querySelector("strong")?.textContent === name)
    ?.querySelector('input[type="checkbox"]') ?? null;

function mockServers(names?: string[]) {
  const fetch = mockApi(names);
  const original = fetch.getMockImplementation()!;
  fetch.mockImplementation(async (url, options) => {
    const request = systemRequest(url, options);
    if (request?.type === "stelis.ListDynamicBotTemplates") {
      return json({
        templates: [
          {
            name: "claude",
            configurable: {
              type: "object",
              properties: {
                servers: {
                  type: "array",
                  items: { type: "string" },
                  default: [],
                  title: "Servers",
                  "x-stelis-options": { source: "servers", label: "Servers" },
                },
              },
            },
          },
        ],
      });
    }
    if (request?.type === "stelis.ReadPluginOptions") {
      return json({
        options: [
          { value: "playwright", label: "Playwright" },
          { value: "mail", label: "Mail", description: "Reads the inbox" },
        ],
      });
    }
    if (request?.type === "stelis.UpdateDynamicBot") {
      return done({ ...request.payload, version: 2 });
    }
    return original(url, options);
  });
  return fetch;
}

test("a field that names an options source is a closed list that says how many are ticked, and a new bot is made with the ticked ones", async () => {
  const fetch = mockServers();
  await render();
  await act(async () => MockWebSocket.last.caughtUp());
  await settle();
  await create("New bot");
  await settle();
  expect(serverBox("Mail")).toBeNull();
  expect(disclosureSummary("Servers")).toBe("None");
  await disclose("Servers");
  await settle();
  expect(form()!.textContent).toContain("Reads the inbox");
  expect((serverBox("Playwright") as HTMLInputElement).checked).toBe(false);
  expect((serverBox("Mail") as HTMLInputElement).checked).toBe(false);
  await typeInput(nameInput(), "Scout");
  await click(serverBox("Mail"));
  expect(disclosureSummary("Servers")).toBe("1 enabled");
  await submit(form());
  expect(payloads(fetch, "stelis.CreateDynamicBot")[0]).toMatchObject({
    name: "Scout",
    config: { servers: ["mail"] },
  });
});

test("editing a bot ticks the options it was saved with and saves the changed ones", async () => {
  const fetch = mockServers(["Scout"]);
  await render();
  await act(async () => {
    MockWebSocket.last.deliver(
      envelope(1, "stelis.DynamicBotCreated", {
        id: "bot-Scout",
        name: "Scout",
        template: "claude",
        version: 1,
        config: { servers: ["playwright"] },
        plugins: [],
      }),
    );
    MockWebSocket.last.caughtUp();
  });
  await settle();
  await click(chatRoot().querySelector(".stelis-chat-bot-row"));
  await click(botSettings());
  await settle();
  expect(disclosureSummary("Servers")).toBe("1 enabled");
  await disclose("Servers");
  await settle();
  expect((serverBox("Playwright") as HTMLInputElement).checked).toBe(true);
  expect((serverBox("Mail") as HTMLInputElement).checked).toBe(false);
  await click(serverBox("Mail"));
  await submit(chatRoot().querySelector('form[aria-label="Settings"]'));
  expect(payloads(fetch, "stelis.UpdateDynamicBot")[0]).toMatchObject({
    id: "bot-Scout",
    config: { servers: ["playwright", "mail"] },
  });
});
