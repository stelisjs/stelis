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
});

const configurable = {
  type: "object",
  properties: {
    model: {
      type: "string",
      enum: ["sonnet", "opus"],
      default: "sonnet",
      title: "Model",
    },
  },
};

const templates = [
  {
    name: "claude",
    prompt: "Help with the research",
    configurable,
    folder: "optional",
  },
  { name: "desk", configurable, folder: "required" },
  { name: "plain", configurable },
  { name: "made", configurable },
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
  folder: "/work/scout",
};

function mockApi(refuse?: string) {
  const fetch = vi.fn(async (url: string, options?: RequestInit) => {
    const request = systemRequest(url, options);
    switch (request?.type) {
      case "stelis.ListBotTemplates":
        return json({ templates });
      case "stelis.ListBots":
        return json({
          bots: [scout],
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
      case "stelis.CreateBot":
        return refuse === undefined
          ? done({ ...request.payload, id: "made", version: 1 })
          : rejected(refuse);
      case "stelis.UpdateBot":
        return done({ ...request.payload, version: 2 });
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
const folderInput = () =>
  chatRoot().querySelector<HTMLInputElement>(
    'input[placeholder="/Users/me/notes"]',
  );
const folderLabel = () =>
  [...chatRoot().querySelectorAll("label")].find((node) =>
    node.textContent?.startsWith("Folder"),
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
  expect(payloads(fetch, "stelis.CreateBot")[0]).toMatchObject({
    name: "Researcher",
    template: "claude",
    config: { model: "sonnet" },
  });
  expect(onSaved).toHaveBeenCalledWith(
    expect.objectContaining({ id: "made", name: "Researcher" }),
  );

  await act(async () =>
    MockWebSocket.last.deliver(
      envelope(1, "stelis.BotCreated", {
        ...payloads(fetch, "stelis.CreateBot")[0],
        id: "made",
      }),
    ),
  );
  expect(instances.made?.name).toBe("Researcher");
});

test("edits a bot with what it has now", async () => {
  const fetch = mockApi();
  const onCancel = vi.fn();
  await render(<ChatBotForm bot="scout" onCancel={onCancel} />);
  await act(async () => {
    MockWebSocket.last.deliver(envelope(1, "stelis.BotCreated", scout));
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
  const sent = payloads(fetch, "stelis.UpdateBot")[0]!;
  expect(sent).toMatchObject({
    id: "scout",
    version: 1,
    prompt: "Find remote jobs",
  });

  await act(async () =>
    MockWebSocket.last.deliver(
      envelope(2, "stelis.BotUpdated", { ...sent, version: 2 }),
    ),
  );
  expect(instances.scout?.prompt).toBe("Find remote jobs");
});

test("shows the folder field for a template with an agent, marks it as needed when nothing else gives the bot a folder, and leaves it out for a template without an agent", async () => {
  const fetch = mockApi();
  await render(<ChatBotForm />);
  await act(async () => MockWebSocket.last.caughtUp());
  await settle();

  expect(folderLabel()?.textContent).toBe("Folderoptional");
  expect(folderInput()?.required).toBe(false);

  await pick(inputFor("Template"), "desk");
  expect(folderLabel()?.textContent).toBe("Folder");
  expect(folderInput()?.required).toBe(true);
  await typeInput(inputFor("Bot"), "Desk");
  await submit(chatRoot().querySelector('form[aria-label="New bot"]'));
  expect(payloads(fetch, "stelis.CreateBot")).toEqual([]);
  expect(
    folderInput()?.closest(".stelis-chat-config-field")?.textContent,
  ).toContain("Choose one.");

  await typeInput(folderInput(), "  /work/desk ");
  await submit(chatRoot().querySelector('form[aria-label="New bot"]'));
  expect(payloads(fetch, "stelis.CreateBot")[0]).toMatchObject({
    name: "Desk",
    template: "desk",
    folder: "/work/desk",
  });

  await pick(inputFor("Template"), "plain");
  expect(folderLabel()).toBeNull();
  expect(folderInput()).toBeNull();
});

test("a bot made without a folder sends none, and the server's refusal of a folder is shown", async () => {
  const fetch = mockApi('There is no folder at "/work/gone".');
  await render(<ChatBotForm />);
  await act(async () => MockWebSocket.last.caughtUp());
  await settle();

  await typeInput(inputFor("Bot"), "Researcher");
  await typeInput(folderInput(), "/work/gone");
  await submit(chatRoot().querySelector('form[aria-label="New bot"]'));
  await settle();
  expect(payloads(fetch, "stelis.CreateBot")[0]).toMatchObject({
    folder: "/work/gone",
  });
  expect(chatRoot().querySelector('[role="alert"]')?.textContent).toBe(
    'There is no folder at "/work/gone".',
  );

  await typeInput(folderInput(), "");
  await submit(chatRoot().querySelector('form[aria-label="New bot"]'));
  expect(payloads(fetch, "stelis.CreateBot")[1]).not.toHaveProperty("folder");
});

test("shows the folder a bot has, and the user changes it there", async () => {
  const fetch = mockApi();
  await render(<ChatBotForm bot="scout" />);
  await act(async () => {
    MockWebSocket.last.deliver(envelope(1, "stelis.BotCreated", scout));
    MockWebSocket.last.caughtUp();
  });
  await settle();

  expect(folderInput()?.value).toBe("/work/scout");
  await typeInput(folderInput(), "/work/scout-2");
  await submit(chatRoot().querySelector('form[aria-label="Settings"]'));
  expect(payloads(fetch, "stelis.UpdateBot")[0]).toMatchObject({
    id: "scout",
    folder: "/work/scout-2",
  });
});

test("a template that makes its bots' folders shows no folder field, and editing such a bot keeps its folder", async () => {
  const fetch = mockApi();
  await render(<ChatBotForm />);
  await act(async () => MockWebSocket.last.caughtUp());
  await settle();

  await pick(inputFor("Template"), "made");
  expect(folderInput()).toBeNull();
  await typeInput(inputFor("Bot"), "Maker");
  await submit(chatRoot().querySelector('form[aria-label="New bot"]'));
  expect(payloads(fetch, "stelis.CreateBot")[0]).toMatchObject({
    name: "Maker",
    template: "made",
  });
  expect(payloads(fetch, "stelis.CreateBot")[0]).not.toHaveProperty("folder");

  await mounted?.unmount();
  const maker = {
    ...scout,
    id: "maker",
    name: "Maker",
    template: "made",
    folder: "/work/maker",
  };
  await render(<ChatBotForm bot="maker" />);
  await act(async () => {
    MockWebSocket.last.deliver(envelope(1, "stelis.BotCreated", maker));
    MockWebSocket.last.caughtUp();
  });
  await settle();

  expect(folderInput()).toBeNull();
  await typeInput(await promptInput(), "Make things");
  await submit(chatRoot().querySelector('form[aria-label="Settings"]'));
  expect(payloads(fetch, "stelis.UpdateBot")[0]).toMatchObject({
    id: "maker",
    prompt: "Make things",
    folder: "/work/maker",
  });
});

test("the folder picker given to the form fills the folder field, and says why picking failed", async () => {
  mockApi();
  const picked: (string | Error | undefined)[] = [
    undefined,
    new Error("The folder picker is busy."),
    "/Users/me/notes",
  ];
  const pickFolder = vi.fn(async () => {
    const next = picked.shift();
    if (next instanceof Error) {
      throw next;
    }
    return next;
  });
  mounted = await mount(
    <StelisProvider url="http://stelis.test">
      <ChatBotForm pickFolder={pickFolder} />
    </StelisProvider>,
  );
  await act(async () => MockWebSocket.last.caughtUp());
  await settle();

  await click(button("Choose folder…"));
  expect(pickFolder).toHaveBeenCalledOnce();
  expect(folderInput()?.value).toBe("");

  await click(button("Choose folder…"));
  await settle();
  expect(
    folderInput()?.closest(".stelis-chat-config-field")?.textContent,
  ).toContain("The folder picker is busy.");

  await click(button("Choose folder…"));
  await settle();
  expect(folderInput()?.value).toBe("/Users/me/notes");
  expect(
    folderInput()?.closest(".stelis-chat-config-field")?.textContent,
  ).not.toContain("busy");
});
