// @vitest-environment happy-dom

import { chatRoot } from "./chat-test-root.js";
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
    .find(
      (node) => node.querySelector(":scope > span")?.textContent === caption,
    )
    ?.querySelector("code") ?? null;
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

function preview(input: { template: string; config: { model?: string } }) {
  return { newSession: `claude --model ${input.config.model} {{prompt}}` };
}

function mockApi(names: string[] = []) {
  const fetch = vi.fn(async (url: string, options?: RequestInit) => {
    const request = systemRequest(url, options);
    switch (request?.type) {
      case "stelis.ListDynamicBotTemplates":
        return json({ templates });
      case "stelis.PreviewDynamicBot":
        return json(preview(request.payload as Parameters<typeof preview>[0]));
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
  await click(buttons("New bot"));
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
    chatRoot().querySelector(".stelis-chat-title strong")?.textContent,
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
  await click(buttons("New bot"));
  await typeInput(nameInput(), "Notes");
  await chooseTemplate("plain");
  expect(inputFor("Template")?.textContent).toBe("plain");
  expect(inputFor("Instructions")).toBeDefined();
  await submit(form());
  expect(payloads(fetch, "stelis.CreateDynamicBot")[0]?.config).toEqual({
    instructions: "Help",
  });
  await click(buttons("New bot"));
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
  await click(buttons("New bot"));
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
  expect(buttons("New bot")).toBeNull();
});

test("previews option and prompt edits, ignores stale responses, and saves the edited prompts", async () => {
  const fetch = mockApi();
  const original = fetch.getMockImplementation()!;
  let first: ((value: Response) => void) | undefined;
  let previews = 0;
  fetch.mockImplementation(async (url, options) => {
    if (is("stelis.PreviewDynamicBot", url, options) && ++previews === 1) {
      return new Promise<Response>((resolve) => {
        first = resolve;
      });
    }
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
  await typeInput(inputFor("Profile prompt")!, "Be concise.");
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 300));
  });
  const commands = chatRoot().querySelector('section[aria-label="Commands"]')!;
  expect(commands.closest('[aria-label="CLI commands"]')).not.toBeNull();
  expect(
    commands.contains(command("CLI command executed on new session")),
  ).toBe(true);
  expect(command("CLI command executed on new session")?.textContent).toBe(
    "claude --model opus {{prompt}}",
  );
  const toggle = command("CLI command executed on new session")!.closest(
    "button",
  )!;
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  await click(toggle);
  expect(toggle.getAttribute("aria-expanded")).toBe("true");
  expect(payloads(fetch, "stelis.PreviewDynamicBot").at(-1)).toMatchObject({
    prompt: "Be concise.",
  });
  await act(async () => {
    first!(json({ newSession: "stale" }));
  });
  expect(
    command("CLI command executed on new session")?.textContent,
  ).not.toContain("stale");
  await submit(form());
  expect(payloads(fetch, "stelis.CreateDynamicBot")[0]).toMatchObject({
    prompt: "Be concise.",
  });
});

test("a preview validation failure clears old commands and recovers on valid input", async () => {
  const fetch = mockApi();
  const original = fetch.getMockImplementation()!;
  fetch.mockImplementation(async (url, options) => {
    const request = systemRequest(url, options);
    if (
      request?.type === "stelis.PreviewDynamicBot" &&
      request.payload.prompt === "fail"
    ) {
      return json({ error: { message: "Preview unavailable" } }, 400);
    }
    return original(url, options);
  });
  await render();
  await click(buttons("New bot"));
  await typeInput(inputFor("Profile prompt")!, "fail");
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 300));
  });
  expect(
    chatRoot().querySelector(".stelis-chat-command-preview")?.textContent,
  ).toContain("Preview unavailable");
  expect(chatRoot().querySelector(".stelis-chat-command")).toBeNull();
  await chooseTemplate("plain");
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 300));
  });
  expect(command("CLI command executed on new session")).not.toBeNull();
});

test("a template whose required settings have no default asks for no preview and creates no bot until they are chosen, and says so", async () => {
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
  await click(buttons("New bot"));
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 300));
  });
  const preview = () =>
    chatRoot().querySelector(".stelis-chat-command-preview");
  expect(payloads(fetch, "stelis.PreviewDynamicBot")).toEqual([]);
  expect(preview()?.textContent).toBe(
    "Choose Model and Effort to see the commands.",
  );
  expect(preview()?.querySelector(".stelis-chat-config-error")).toBeNull();

  await typeInput(nameInput(), "Scout");
  await submit(form());
  expect(payloads(fetch, "stelis.CreateDynamicBot")).toEqual([]);
  expect(chatRoot().querySelector('[role="alert"]')?.textContent).toBe(
    "Check the highlighted settings.",
  );
  expect(chatRoot().textContent).toContain("Choose one.");

  for (const [field, value] of [
    ["Model", "opus"],
    ["Effort", "low"],
  ] as const) {
    await click(inputFor(field));
    await click(
      [...chatRoot().querySelectorAll('[role="option"]')].find(
        (node) => node.textContent === value,
      )!,
    );
  }
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 300));
  });
  expect(payloads(fetch, "stelis.PreviewDynamicBot")).toMatchObject([
    { config: { model: "opus", effort: "low" } },
  ]);
  expect(command("CLI command executed on new session")?.textContent).toBe(
    "claude --model opus {{prompt}}",
  );
});

test("the side menu shows one panel at a time and opens the profile with the first issue", async () => {
  mockApi();
  await render();
  await click(buttons("New bot"));
  const panel = (label: string) =>
    chatRoot().querySelector(
      `.stelis-chat-create-layout [aria-label="${label}"]:not(form)`,
    )!;
  const current = () =>
    chatRoot().querySelector(
      '.stelis-chat-create-nav button[aria-current="true"]',
    )?.textContent;
  expect(
    [...chatRoot().querySelectorAll(".stelis-chat-create-nav button")].map(
      (node) => node.textContent,
    ),
  ).toEqual(["Bot profile", "CLI commands"]);
  expect(current()).toBe("Bot profile");
  expect(panel("Bot profile").closest("[hidden]")).toBeNull();
  expect(panel("CLI commands").closest("[hidden]")).not.toBeNull();
  await typeInput(nameInput(), "Tabs");
  await click(menu("CLI commands"));
  expect(current()).toBe("CLI commands");
  expect(panel("Bot profile").closest("[hidden]")).not.toBeNull();
  expect(panel("CLI commands").closest("[hidden]")).toBeNull();
  await click(menu("Bot profile"));
  await typeInput(inputFor("Extra")!, "{");
  await click(menu("CLI commands"));
  await submit(form());
  expect(current()).toBe("Bot profile");
  expect(panel("Bot profile").closest("[hidden]")).toBeNull();
});

test("assigns a random avatar once per new form and preserves it while changing settings", async () => {
  mockApi();
  vi.spyOn(Math, "random").mockReturnValue(0.999);
  await render();
  await click(buttons("New bot"));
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
  await click(buttons("New bot"));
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
  expect((inputFor("Profile prompt") as HTMLTextAreaElement).value).toBe(
    "Saved prompt",
  );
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
  await typeInput(inputFor("Profile prompt")!, "Edited prompt");
  await submit(editForm());
  expect(chatRoot().querySelector('[role="alert"]')?.textContent).toBe(
    "Save failed",
  );
  expect((inputFor("Profile prompt") as HTMLTextAreaElement).value).toBe(
    "Edited prompt",
  );
  fail = false;
  await submit(editForm());
  expect(editForm()).toBeNull();
  expect(
    chatRoot().querySelector(".stelis-chat-title strong")?.textContent,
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
  expect(avatarIn(".stelis-chat-toolbar")).toBe("proud-square");
  await click(botSettings());
  await typeInput(inputFor("Profile prompt")!, "Discard this");
  await click(buttons("Cancel"));
  expect(saved.prompt).toBe("Edited prompt");
  saved = {
    ...saved,
    name: "Remote name",
    version: 3,
    avatar: "suspicious-drop",
    prompt: "Remote edit",
  };
  await act(async () => {
    MockWebSocket.last.deliver({
      ...envelope(4, "stelis.DynamicBotUpdated", saved),
      version: 3,
    });
  });
  await settle();
  expect(
    chatRoot().querySelector(".stelis-chat-title strong")?.textContent,
  ).toBe("Remote name");
  expect(chatRoot().querySelectorAll(".stelis-chat-bot-row")).toHaveLength(1);
  expect(avatarIn(".stelis-chat-toolbar")).toBe("suspicious-drop");
  await click(botSettings());
  expect((inputFor("Profile prompt") as HTMLTextAreaElement).value).toBe(
    "Remote edit",
  );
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
  await typeInput(inputFor("Profile prompt")!, "My unsaved prompt");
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
  expect((inputFor("Profile prompt") as HTMLTextAreaElement).value).toBe(
    "My unsaved prompt",
  );
  expect(saved).toMatchObject({ avatar: "suspicious-drop", version: 2 });
  await click(buttons("Cancel"));
  await click(botSettings());
  await submit(chatRoot().querySelector('form[aria-label="Settings"]'));
  const saves = payloads(fetch, "stelis.UpdateDynamicBot");
  expect(saves.map((payload) => payload.version)).toEqual([1, 2]);
  expect(saved).toMatchObject({ avatar: "suspicious-drop", version: 3 });
  for (const payload of payloads(fetch, "stelis.PreviewDynamicBot")) {
    expect(payload).not.toHaveProperty("version");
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
    chatRoot().querySelector(".stelis-chat-title strong")?.textContent,
  ).toBe("My chef");
  expect(avatarIn(".stelis-chat-toolbar")).toBe("amazed-pebble");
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
  await click(buttons("Cancel"));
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
    chatRoot().querySelector(".stelis-chat-title strong")?.textContent,
  ).toBe("Renamed chef");
  expect(avatarIn(".stelis-chat-toolbar")).toBe("proud-square");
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
  expect(
    chatRoot().querySelector(".stelis-chat-bot-row")?.textContent,
  ).toContain("Closer");
});

const plugin = (name: string, tools: string[], description?: string) => ({
  name,
  description,
  tools,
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
  chatRoot().querySelector('[role="group"][aria-labelledby$="-plugins"]');
const pluginLabel = (name: string) =>
  [...(pluginGroup()?.querySelectorAll("label") ?? [])].find(
    (label) => label.querySelector("strong")?.textContent === name,
  );
const pluginBox = (name: string) =>
  pluginLabel(name)?.querySelector('[role="checkbox"]') ?? null;
const tick = (name: string) =>
  click(pluginLabel(name)?.querySelector('input[type="checkbox"]') ?? null);

test("the form lists the plugins that have a tool and sends the ticked ones", async () => {
  const fetch = mockPlugins([
    plugin("catalogue", ["catalogue.SaveEntries"], "Lists that bots share"),
    plugin("discord", ["discord.Post"]),
    plugin("quiet", []),
  ]);
  await render();
  await act(async () => MockWebSocket.last.caughtUp());
  await settle();
  await click(buttons("New bot"));
  await settle();
  expect(
    [...pluginGroup()!.querySelectorAll("strong")].map(
      (node) => node.textContent,
    ),
  ).toEqual(["catalogue", "discord"]);
  expect(pluginGroup()!.textContent).toContain("Lists that bots share");
  await typeInput(nameInput(), "Scout");
  await tick("catalogue");
  await vi.waitFor(() =>
    expect(payloads(fetch, "stelis.PreviewDynamicBot").at(-1)).toMatchObject({
      plugins: ["catalogue"],
    }),
  );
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
  await click(buttons("New bot"));
  await settle();
  expect(form()).not.toBeNull();
  expect(pluginGroup()).toBeNull();
});
