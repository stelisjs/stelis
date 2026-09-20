// @vitest-environment happy-dom
import { Storage } from "happy-dom";
import { act } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { MockEventSource, envelope } from "../../../test/helpers/mock-event-source.js";
import {
  click,
  mount,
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
          items: { type: "string", enum: ["Read", "WebSearch"] },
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
  [...document.querySelectorAll("button")].find((node) => node.textContent === text) ?? null;
const inputFor = (text: string) => {
  const label = [...document.querySelectorAll("label")].find((node) => node.textContent === text)!;
  return label.htmlFor ? document.getElementById(label.htmlFor) : label.querySelector("input");
};
const form = () => document.querySelector('form[aria-label="New bot"]');
const nameInput = () => inputFor("Bot");
async function render() {
  mounted = await mount(
    <StelisProvider url="http://stelis.test">
      <Chat dynamicBots open />
    </StelisProvider>,
  );
}

function mockApi(names: string[] = []) {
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
          { name: "stelis.TaskFailed", schema: { type: "object" } },
        ],
        commands: [{ name: "AddRecipe", schema: { type: "object", properties: { title: {} } } }],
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
    if (url.endsWith("/api/runs")) return json({ runs: [] });
    return json({});
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

async function typeTextarea(element: Element, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
  await act(async () => {
    setter.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

test("creates a bot with schema defaults and edited typed settings, then receives live replies", async () => {
  const fetch = mockApi();
  await render();
  await act(async () => MockEventSource.last.caughtUp());
  await settle();
  await click(buttons("New bot"));
  expect(document.activeElement).toBe(nameInput());
  expect(document.querySelector(".stelis-chat-avatar-options")).toBeNull();
  expect(document.querySelectorAll(".stelis-chat-avatar-picker img")).toHaveLength(1);
  await click(document.querySelector(".stelis-chat-avatar-trigger"));
  const avatars = document.querySelectorAll(".stelis-chat-avatar-options button");
  expect(avatars).toHaveLength(CHAT_BOT_AVATARS.length);
  expect(
    document.querySelectorAll('.stelis-chat-avatar-options [aria-selected="true"]'),
  ).toHaveLength(1);
  expect(new Set(CHAT_BOT_AVATARS.map((entry) => entry.src)).size).toBe(CHAT_BOT_AVATARS.length);
  await click(avatars[19]!);
  expect(document.querySelector(".stelis-chat-avatar-options")).toBeNull();
  expect(document.querySelector(".stelis-chat-avatar-trigger img")?.getAttribute("src")).toBe(
    botAvatarUrl("cobalt"),
  );
  await typeInput(nameInput(), "Researcher");
  await click(inputFor("Model"));
  await click(
    [...document.querySelectorAll('[role="option"]')].find((node) => node.textContent === "opus")!,
  );
  await click(inputFor("WebSearch"));
  await click(inputFor("Enabledoptional"));
  await submit(form());
  const post = fetch.mock.calls.find(
    ([url, options]) => url.endsWith("/api/bots") && options?.method === "POST",
  );
  expect(JSON.parse(String(post![1]!.body))).toEqual({
    name: "Researcher",
    avatar: "cobalt",
    withinMs: 300000,
    newSessionPrompt: "Help with {{pendingMessages}}",
    reopenedSessionPrompt: "Continue {{pendingMessages}}",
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
  expect(document.querySelector(".stelis-chat-title strong")?.textContent).toBe("Researcher");
  await typeTextarea(document.querySelector(".stelis-chat-compose textarea")!, "Hello");
  await submit(document.querySelector(".stelis-chat-compose"));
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
        channel: { kind: "api" },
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
  expect(document.querySelector('[role="log"]')?.textContent).toContain("Ready to help");
  expect(document.querySelectorAll(".stelis-chat-bot-row")).toHaveLength(1);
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
        channel: { kind: "api" },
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
  expect(document.querySelectorAll(".stelis-chat-bot-row")).toHaveLength(1);
  await click(document.querySelector(".stelis-chat-bot-row"));
  expect(document.querySelector('[role="log"]')?.textContent).toContain("Saved reply");
});

test("switching templates resets settings; cancel makes no write", async () => {
  const fetch = mockApi();
  await render();
  await click(buttons("New bot"));
  await typeInput(nameInput(), "Notes");
  await click(inputFor("plain"));
  expect(document.querySelector('[role="radiogroup"][aria-labelledby]')?.textContent).toContain(
    "plain",
  );
  expect(inputFor("Instructionsoptional")).toBeDefined();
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
  await typeTextarea(form()!.querySelector(".stelis-chat-config-json")!, "bad json");
  await submit(form());
  expect(
    fetch.mock.calls.some(
      ([url, options]) => url.endsWith("/api/bots") && options?.method === "POST",
    ),
  ).toBe(false);
  expect(document.querySelector('[role="alert"]')?.textContent).toBe(
    "Check the highlighted settings.",
  );
  await typeTextarea(form()!.querySelector(".stelis-chat-config-json")!, "{}");
  await submit(form());
  expect(document.querySelector('[role="alert"]')?.textContent).toBe("Invalid model.");
  expect((nameInput() as HTMLInputElement).value).toBe("Kept");
  expect(form()!.textContent).toContain("Choose an available model.");
});

test("discovery errors offer retry, while an empty template list has no create button", async () => {
  const fetch = mockApi();
  fetch.mockResolvedValue(json({ error: { message: "Offline" } }, 503));
  await render();
  expect(document.querySelector('[role="alert"]')?.textContent).toContain(
    "Could not load bot templates.",
  );
  fetch.mockImplementation(async (url) =>
    json(url.endsWith("/api/bots") ? { bots: [] } : { templates: [] }),
  );
  await click(buttons("Retry"));
  expect(document.querySelector('[role="alert"]')).toBeNull();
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
    [...document.querySelectorAll('[role="option"]')].find((node) => node.textContent === "opus")!,
  );
  await typeTextarea(inputFor("New session prompt")!, "Be concise.");
  await click(buttons("Advanced options"));
  await typeTextarea(inputFor("Reopened session prompt")!, "Continue briefly.");
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 300));
  });
  expect(document.querySelector("pre")).toBeNull();
  const footer = document.querySelector("footer.stelis-chat-create-actions")!;
  expect(footer.firstElementChild?.textContent).toContain(
    "When you send a message, this command will be executed.",
  );
  const link = buttons("this command")!;
  expect(footer.contains(link)).toBe(true);
  expect(footer.querySelector('[role="tooltip"]')).toBeNull();
  await click(link);
  expect(footer.querySelector('[role="tooltip"]')).not.toBeNull();
  expect(document.querySelector('pre[aria-label="On new session"] code')?.textContent).toBe(
    "claude --model opus {{newSessionPrompt}}",
  );
  expect(
    document.querySelector('pre[aria-label="On reopening session"] code')?.textContent,
  ).toContain("{{reopenedSessionPrompt}}");
  await act(async () => {
    link.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  });
  expect(document.querySelector("pre")).toBeNull();
  const reference = document.querySelector('aside[aria-label="Triggers"]')!;
  expect(reference.textContent).not.toContain("this command");
  expect(reference.querySelector('[role="tooltip"]')).toBeNull();
  expect(reference.textContent).not.toContain("Variables");
  for (const prompt of ["New session prompt", "Reopened session prompt"]) {
    const trigger = form()!.querySelector(`button[aria-label="Variables: ${prompt}"]`)!;
    await click(trigger);
    const tooltip = form()!.querySelector('[role="tooltip"]')!;
    expect([...tooltip.querySelectorAll("li")].map((node) => node.textContent)).toEqual([
      "{{model}}",
      "{{pendingMessages}}",
      "{{recentMessages}}",
    ]);
    await act(async () => {
      trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(form()!.querySelector('[role="tooltip"]')).toBeNull();
  }
  expect(reference.textContent).not.toContain("Be concise.");
  const request = fetch.mock.calls.filter(([url]) => url.endsWith("/preview")).at(-1)!;
  expect(JSON.parse(String(request[1]?.body))).toMatchObject({
    newSessionPrompt: "Be concise.",
    reopenedSessionPrompt: "Continue briefly.",
  });
  await act(async () => {
    first!(json({ newSession: "stale", reopenSession: "stale" }));
  });
  await click(buttons("this command"));
  expect(
    document.querySelector('pre[aria-label="On new session"] code')?.textContent,
  ).not.toContain("stale");
  await submit(form());
  const saved = fetch.mock.calls.find(
    ([url, options]) => url.endsWith("/api/bots") && options?.method === "POST",
  );
  expect(JSON.parse(String(saved![1]!.body))).toMatchObject({
    newSessionPrompt: "Be concise.",
    reopenedSessionPrompt: "Continue briefly.",
  });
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
  await typeTextarea(inputFor("New session prompt")!, "fail");
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 300));
  });
  await click(buttons("this command"));
  expect(document.querySelector(".stelis-chat-command-preview")?.textContent).toContain(
    "Preview unavailable",
  );
  expect(document.querySelector(".stelis-chat-command-preview pre")).toBeNull();
  await click(inputFor("plain"));
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 300));
  });
  expect(document.querySelector('pre[aria-label="On new session"]')).not.toBeNull();
  expect(document.querySelector('pre[aria-label="On reopening session"]')).toBeNull();
  expect(document.querySelector('[role="tooltip"]')?.textContent).toContain(
    "starts a new session for each turn",
  );
  expect(buttons("Advanced options")).toBeNull();
  await click(form()!.querySelector('button[aria-label="Variables: New session prompt"]'));
  expect(form()!.querySelector('[role="tooltip"]')?.textContent).toContain(
    "This template does not define state variables.",
  );
  expect(form()!.querySelector('[role="tooltip"]')?.textContent).not.toContain("pendingMessages");
});

test("advanced options toggle the reopened preview and preserve edited settings when collapsed", async () => {
  const fetch = mockApi();
  await render();
  await click(buttons("New bot"));
  const toggle = buttons("Advanced options")!;
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  expect(inputFor("Reopened session prompt")!.closest("[hidden]")).not.toBeNull();
  await click(buttons("this command"));
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 300));
  });
  expect(document.querySelector('pre[aria-label="On reopening session"]')).not.toBeNull();
  await click(toggle);
  expect(toggle.getAttribute("aria-expanded")).toBe("true");
  expect((inputFor("Session reuse window (ms)") as HTMLInputElement).value).toBe("300000");
  expect(form()!.textContent).toContain("0 always starts a new session");
  await typeInput(nameInput(), "Advanced");
  await typeInput(inputFor("Session reuse window (ms)"), "0");
  await typeTextarea(inputFor("Reopened session prompt")!, "Continue here.");
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 300));
  });
  expect(document.querySelector('pre[aria-label="On reopening session"]')).not.toBeNull();
  await click(toggle);
  expect(document.querySelector('pre[aria-label="On reopening session"]')).not.toBeNull();
  await click(toggle);
  expect((inputFor("Session reuse window (ms)") as HTMLInputElement).value).toBe("0");
  expect((inputFor("Reopened session prompt") as HTMLTextAreaElement).value).toBe("Continue here.");
  await click(toggle);
  await submit(form());
  const saved = fetch.mock.calls.find(
    ([url, options]) => url.endsWith("/api/bots") && options?.method === "POST",
  );
  expect(JSON.parse(String(saved![1]!.body))).toMatchObject({
    withinMs: 0,
    reopenedSessionPrompt: "Continue here.",
  });
});

test("invalid hidden reopen duration opens advanced options and prevents creation", async () => {
  const fetch = mockApi();
  await render();
  await click(buttons("New bot"));
  await typeInput(nameInput(), "Invalid duration");
  await click(buttons("Advanced options"));
  await typeInput(inputFor("Session reuse window (ms)"), "-1");
  await click(buttons("Advanced options"));
  await submit(form());
  expect(buttons("Advanced options")!.getAttribute("aria-expanded")).toBe("true");
  expect(form()!.textContent).toContain("Enter a non-negative duration in milliseconds.");
  expect(
    fetch.mock.calls.some(
      ([url, options]) => url.endsWith("/api/bots") && options?.method === "POST",
    ),
  ).toBe(false);
  await click(inputFor("plain"));
  expect(buttons("Advanced options")).toBeNull();
  await click(inputFor("claude"));
  expect(buttons("Advanced options")!.getAttribute("aria-expanded")).toBe("false");
  expect((inputFor("Session reuse window (ms)") as HTMLInputElement).value).toBe("300000");
});

test("assigns a random avatar once per new form and preserves it while changing settings", async () => {
  mockApi();
  vi.spyOn(Math, "random").mockReturnValue(0.999);
  await render();
  await click(buttons("New bot"));
  const selected = () =>
    (document.querySelector(".stelis-chat-avatar-trigger") as HTMLButtonElement).value;
  expect(selected()).toBe(CHAT_BOT_AVATARS.at(-1)!.id);
  const trigger = document.querySelector(".stelis-chat-avatar-trigger") as HTMLButtonElement;
  await click(trigger);
  expect(trigger.getAttribute("aria-expanded")).toBe("true");
  await act(async () => {
    trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  });
  expect(trigger.getAttribute("aria-expanded")).toBe("false");
  expect(document.querySelector("dialog")?.open).toBe(true);
  await click(trigger);
  await act(async () => {
    document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
  });
  expect(trigger.getAttribute("aria-expanded")).toBe("false");
  await act(async () => {
    trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
  });
  await act(async () => {
    trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true }));
  });
  await act(async () => {
    trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
  expect(trigger.getAttribute("aria-expanded")).toBe("false");
  expect(selected()).toBe("orbit");
  // Restore the last portrait before checking that subsequent edits preserve it.
  await click(trigger);
  await click(
    document.querySelector(
      `.stelis-chat-avatar-options button[value="${CHAT_BOT_AVATARS.at(-1)!.id}"]`,
    ),
  );
  vi.mocked(Math.random).mockReturnValue(0);
  await typeInput(nameInput(), "Random");
  await click(inputFor("plain"));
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
        channel: { kind: "api" },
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
  await click(document.querySelector(".stelis-chat-bot-row"));
  await typeTextarea(document.querySelector(".stelis-chat-compose textarea")!, "Unsent draft");
  await click(buttons("Edit bot"));
  const editForm = () => document.querySelector('form[aria-label="Edit bot"]');
  expect(editForm()).not.toBeNull();
  expect((nameInput() as HTMLInputElement).readOnly).toBe(false);
  await typeInput(nameInput(), "Renamed");
  expect((inputFor("New session prompt") as HTMLTextAreaElement).value).toBe("Saved prompt");
  expect((inputFor("Extraoptional") as HTMLTextAreaElement).value).toContain('"detailed"');
  expect((document.querySelector(".stelis-chat-avatar-trigger") as HTMLButtonElement).value).toBe(
    "mint",
  );
  await click(buttons("Advanced options"));
  expect((inputFor("Session reuse window (ms)") as HTMLInputElement).value).toBe("12345");
  expect((inputFor("Reopened session prompt") as HTMLTextAreaElement).value).toBe(
    "Saved continuation",
  );
  await click(document.querySelector(".stelis-chat-avatar-trigger"));
  await click(document.querySelector('.stelis-chat-avatar-options button[value="nova"]'));
  await typeTextarea(inputFor("New session prompt")!, "Edited prompt");
  await submit(editForm());
  expect(document.querySelector('[role="alert"]')?.textContent).toBe("Save failed");
  expect((inputFor("New session prompt") as HTMLTextAreaElement).value).toBe("Edited prompt");
  fail = false;
  await submit(editForm());
  expect(editForm()).toBeNull();
  expect(document.querySelector(".stelis-chat-title strong")?.textContent).toBe("Renamed");
  expect(document.querySelectorAll(".stelis-chat-bot-row")).toHaveLength(1);
  expect(saved).toMatchObject({
    id: "bot-Saved",
    name: "Renamed",
    avatar: "nova",
    newSessionPrompt: "Edited prompt",
    withinMs: 12345,
  });
  expect(saved.config.extra).toEqual({ tone: "detailed" });
  expect(document.querySelector('[role="log"]')?.textContent).toContain("Existing reply");
  expect(
    (document.querySelector(".stelis-chat-compose textarea") as HTMLTextAreaElement).value,
  ).toBe("Unsent draft");
  expect(document.querySelector(".stelis-chat-toolbar img")?.getAttribute("src")).toBe(
    botAvatarUrl("nova"),
  );
  await click(buttons("Edit bot"));
  await typeTextarea(inputFor("New session prompt")!, "Discard this");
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
  expect(document.querySelector(".stelis-chat-title strong")?.textContent).toBe("Remote name");
  expect(document.querySelectorAll(".stelis-chat-bot-row")).toHaveLength(1);
  expect(document.querySelector(".stelis-chat-toolbar img")?.getAttribute("src")).toBe(
    botAvatarUrl("cloud"),
  );
  await click(buttons("Edit bot"));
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
  await click(document.querySelector(".stelis-chat-bot-row"));
  await typeTextarea(document.querySelector(".stelis-chat-compose textarea")!, "Hello");
  await submit(document.querySelector(".stelis-chat-compose"));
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
        channel: { kind: "api" },
      }),
    );
    MockEventSource.last.caughtUp();
  });
  await settle();
  await submit(document.querySelector(".stelis-chat-compose"));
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
  await click(document.querySelector(".stelis-chat-bot-row"));
  await click(buttons("Edit bot"));
  await typeTextarea(inputFor("New session prompt")!, "My unsaved prompt");
  saved = { ...saved, avatar: "cloud", version: 2 };
  await act(async () => {
    MockEventSource.last.deliver({ ...envelope(2, "stelis.DynamicBotUpdated", saved), version: 2 });
  });
  await settle();
  await submit(document.querySelector('form[aria-label="Edit bot"]'));
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("Settings changed");
  expect((inputFor("New session prompt") as HTMLTextAreaElement).value).toBe("My unsaved prompt");
  expect(saved).toMatchObject({ avatar: "cloud", version: 2 });
  await click(buttons("Cancel"));
  await click(buttons("Edit bot"));
  await submit(document.querySelector('form[aria-label="Edit bot"]'));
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
  expect(document.querySelectorAll(".stelis-chat-bot-row")).toHaveLength(0);
  persisted = true;
  await act(async () => {
    MockEventSource.last.deliver(
      { ...envelope(1, "stelis.DynamicBotCreated", saved), version: 1 },
      envelope(2, "stelis.ChatOpened", {
        chatId: "book",
        bot: saved.id,
        channel: { kind: "api" },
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
  expect(document.querySelectorAll(".stelis-chat-bot-row")).toHaveLength(1);
  await click(document.querySelector(".stelis-chat-bot-row"));
  expect(document.querySelector(".stelis-chat-title strong")?.textContent).toBe("My chef");
  expect(document.querySelector(".stelis-chat-toolbar img")?.getAttribute("src")).toBe(
    botAvatarUrl("orbit"),
  );
  expect(document.querySelector('[role="log"]')?.textContent).toContain("Recipe saved");
  await click(buttons("Check pantry"));
  expect(
    (document.querySelector(".stelis-chat-compose textarea") as HTMLTextAreaElement).value,
  ).toBe("Check my pantry");
  await submit(document.querySelector(".stelis-chat-compose"));
  expect(
    fetch.mock.calls.some(
      ([url, options]) =>
        url.endsWith("/api/chats/book/messages") &&
        options?.method === "POST" &&
        JSON.parse(String(options.body)).content === "Check my pantry",
    ),
  ).toBe(true);
  expect(fetch.mock.calls.some(([url]) => url.endsWith(`/api/bots/${saved.id}/chats`))).toBe(false);
  await click(buttons("Edit bot"));
  expect((nameInput() as HTMLInputElement).value).toBe("My chef");
  await click(buttons("Cancel"));
  saved = { ...saved, name: "Renamed chef", avatar: "nova", version: 2 };
  await act(async () => {
    MockEventSource.last.deliver({ ...envelope(4, "stelis.DynamicBotUpdated", saved), version: 2 });
  });
  await settle();
  expect(document.querySelectorAll(".stelis-chat-bot-row")).toHaveLength(1);
  expect(document.querySelector(".stelis-chat-title strong")?.textContent).toBe("Renamed chef");
  expect(document.querySelector(".stelis-chat-toolbar img")?.getAttribute("src")).toBe(
    botAvatarUrl("nova"),
  );
});

test("adds event and command messages and saves them with the bot", async () => {
  const fetch = mockApi();
  await render();
  await act(async () => MockEventSource.last.caughtUp());
  await settle();
  await click(buttons("New bot"));
  await typeInput(nameInput(), "Watcher");
  const section = () => document.querySelector('section[aria-label="Triggers"]')!;
  const rows = () => [...section().querySelectorAll(".stelis-chat-trigger")];
  expect(section().textContent).toContain("No triggers yet");
  expect(rows()).toHaveLength(0);
  await click(buttons("Add trigger"));
  await click(buttons("Add trigger"));
  expect(rows()).toHaveLength(2);
  expect(rows()[0]!.querySelector("select")!.value).toBe("event:RecipeAdded");
  expect([...rows()[0]!.querySelectorAll("optgroup")].map((node) => node.label)).toEqual([
    "Events",
    "Commands",
  ]);
  expect(rows()[0]!.querySelector("textarea")!.value).toBe("");
  expect(section().querySelector(".stelis-chat-payload")).toBeNull();
  expect(section().querySelector(".stelis-chat-trigger-kind")).toBeNull();
  expect(section().querySelector("header p")).toBeNull();
  expect(rows()[0]!.querySelector(".stelis-chat-trigger-message p")).toBeNull();
  const select = rows()[1]!.querySelector("select")!;
  await act(async () => {
    select.value = "command:AddRecipe";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(rows()[1]!.querySelector("select")!.value).toBe("command:AddRecipe");
  await typeTextarea(rows()[0]!.querySelector("textarea")!, "");
  await submit(form());
  expect(section().querySelector('[role="alert"]')?.textContent).toBe(
    "Each trigger needs a type and a message.",
  );
  expect(
    fetch.mock.calls.some(
      ([, options]) =>
        options?.method === "POST" && String(options.body).includes('"name":"Watcher"'),
    ),
  ).toBe(false);

  await typeTextarea(rows()[0]!.querySelector("textarea")!, "Recipe {{payload.title}} arrived");
  expect(section().querySelector('[role="alert"]')).toBeNull();

  await click(rows()[1]!.querySelector(".stelis-chat-trigger-remove"));
  expect(rows()).toHaveLength(1);
  await submit(form());
  const post = fetch.mock.calls.find(
    ([url, options]) => url.endsWith("/api/bots") && options?.method === "POST",
  );
  expect(JSON.parse(String(post![1]!.body)).triggers).toEqual([
    { kind: "event", type: "RecipeAdded", message: "Recipe {{payload.title}} arrived" },
  ]);
});
