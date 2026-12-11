// @vitest-environment happy-dom

import { chatRoot, disclose, pick, promptInput } from "./chat-test-root.js";
import { Storage } from "happy-dom";
import { act, useEffect, type ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import {
  MockWebSocket,
  envelope,
} from "../../../test/helpers/mock-web-socket.js";
import {
  click,
  mount,
  settle,
  submit,
  type as typeInput,
  type Mounted,
} from "../../../test/helpers/react.js";
import { ChatBotForm, StelisProvider, useChats, type Chats } from "../index.js";
import { done, json, payloads, systemRequest } from "./system-fetch.js";

let mounted: Mounted | undefined;
beforeEach(() => {
  MockWebSocket.install();
  vi.stubGlobal("localStorage", new Storage());
});
afterEach(async () => {
  await mounted?.unmount();
  mounted = undefined;
  vi.unstubAllGlobals();
});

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
      },
    },
  },
];

const scout = {
  id: "scout",
  name: "Scout",
  avatar: "curious-lion",
  template: "claude",
  version: 1,
  config: { model: "opus" },
  prompt: "Find jobs",
  plugins: ["discord"],
};

const agentSettings = {
  configurable: {
    type: "object",
    properties: {
      model: {
        type: "string",
        enum: ["opus", "sonnet"],
        default: "opus",
        title: "Model",
      },
    },
  },
  config: { model: "opus" },
  version: 2,
};

function mockApi() {
  const fetch = vi.fn(async (url: string, options?: RequestInit) => {
    const request = systemRequest(url, options);
    switch (request?.type) {
      case "stelis.ListDynamicBotTemplates":
        return json({ templates });
      case "stelis.ListBots":
        return json({
          bots: [
            scout,
            { id: "agent", name: "Agent", settings: agentSettings },
          ],
        });
      case "stelis.ListPlugins":
        return json({
          plugins: [
            {
              name: "discord",
              tools: ["discord.Post"],
              schema: null,
              values: {},
              configured: true,
            },
          ],
        });
      case "stelis.CreateDynamicBot":
        return done({ ...request.payload, id: "made", version: 1 });
      case "stelis.UpdateDynamicBot":
        return done({ ...request.payload, version: 2 });
      case "stelis.UpdateBotSettings":
        return done({
          ...agentSettings,
          config: request.payload.config,
          version: 3,
        });
    }
    return request?.kind === "command" ? done() : json({});
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

let instances: Chats["instances"] = {};
function Instances() {
  const current = useChats((chats) => chats.instances);
  useEffect(() => {
    instances = current;
  });
  return null;
}

const button = (label: string) =>
  [...chatRoot().querySelectorAll("button")].find(
    (node) => (node.getAttribute("aria-label") ?? node.textContent) === label,
  ) ?? null;
const inputFor = (text: string) => {
  const label = [...chatRoot().querySelectorAll("label")].find(
    (node) => node.textContent === text,
  )!;
  return chatRoot().getElementById(label.htmlFor)!;
};

async function render(form: ReactNode) {
  mounted = await mount(
    <StelisProvider url="http://stelis.test">
      <Instances />
      {form}
    </StelisProvider>,
  );
}

test("makes a bot without a chat on the page", async () => {
  const fetch = mockApi();
  const onSaved = vi.fn();
  await render(<ChatBotForm onSaved={onSaved} />);
  await act(async () => MockWebSocket.last.caughtUp());
  await settle();

  expect(button("Back")).toBeNull();
  expect(button("Close")).toBeNull();
  expect(button("Cancel")).toBeNull();
  await typeInput(inputFor("Bot"), "Researcher");
  await submit(chatRoot().querySelector('form[aria-label="New bot"]'));
  expect(payloads(fetch, "stelis.CreateDynamicBot")[0]).toMatchObject({
    name: "Researcher",
    template: "claude",
    config: { model: "sonnet" },
  });
  expect(onSaved).toHaveBeenCalledWith(
    expect.objectContaining({ id: "made", name: "Researcher" }),
  );

  await act(async () =>
    MockWebSocket.last.deliver(
      envelope(1, "stelis.DynamicBotCreated", {
        ...payloads(fetch, "stelis.CreateDynamicBot")[0],
        id: "made",
      }),
    ),
  );
  expect(instances.made?.name).toBe("Researcher");
});

test("edits a bot made in the chat with what it has now", async () => {
  const fetch = mockApi();
  const onCancel = vi.fn();
  await render(<ChatBotForm bot="scout" onCancel={onCancel} />);
  await act(async () => {
    MockWebSocket.last.deliver(envelope(1, "stelis.DynamicBotCreated", scout));
    MockWebSocket.last.caughtUp();
  });
  await settle();

  expect(button("Close")).toBeNull();
  await click(button("Back"));
  expect(onCancel).toHaveBeenCalledOnce();
  expect((inputFor("Bot") as HTMLInputElement).value).toBe("Scout");
  expect(
    chatRoot().querySelector(".stelis-chat-avatar-trigger svg"),
  ).not.toBeNull();
  expect(inputFor("Template").textContent).toBe("claude");
  expect(inputFor("Model").textContent).toBe("opus");
  await disclose("Plugins");
  expect(
    chatRoot()
      .querySelector('[role="group"] [role="checkbox"]')
      ?.getAttribute("aria-checked"),
  ).toBe("true");
  const prompt = await promptInput();
  expect(prompt.value).toBe("Find jobs");

  await typeInput(prompt, "Find remote jobs");
  await submit(chatRoot().querySelector('form[aria-label="Settings"]'));
  const sent = payloads(fetch, "stelis.UpdateDynamicBot")[0]!;
  expect(sent).toMatchObject({
    id: "scout",
    version: 1,
    prompt: "Find remote jobs",
  });

  await act(async () =>
    MockWebSocket.last.deliver(
      envelope(2, "stelis.DynamicBotUpdated", { ...sent, version: 2 }),
    ),
  );
  expect(instances.scout?.prompt).toBe("Find remote jobs");
});

test("edits the settings of a bot from the config", async () => {
  const fetch = mockApi();
  const onSaved = vi.fn();
  await render(<ChatBotForm bot="agent" onSaved={onSaved} />);
  await act(async () => MockWebSocket.last.caughtUp());
  await settle();

  expect(button("Back")).toBeNull();
  expect(button("Close")).toBeNull();
  expect(
    chatRoot().querySelector(".stelis-chat-side-identity strong")?.textContent,
  ).toBe("Agent");
  await pick(inputFor("Model"), "sonnet");
  await submit(chatRoot().querySelector(".stelis-chat-bot-settings"));
  expect(payloads(fetch, "stelis.UpdateBotSettings")[0]).toEqual({
    bot: "agent",
    config: { model: "sonnet" },
    version: 2,
  });
  await settle();
  expect(onSaved).toHaveBeenCalledWith(
    expect.objectContaining({ id: "agent", config: { model: "sonnet" } }),
  );
});
