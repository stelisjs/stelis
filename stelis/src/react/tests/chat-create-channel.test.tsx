// @vitest-environment happy-dom
import { chatRoot, pick } from "./chat-test-root.js";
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
  settle,
  submit,
  type,
  type Mounted,
} from "../../../test/helpers/react.js";
import { Chat, StelisProvider } from "../index.js";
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

function server(created: () => Response = () => done({ channelId: "c1" })) {
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    const request = systemRequest(url, init);
    switch (request?.type) {
      case "stelis.ListBots":
        return json({
          bots: [
            { id: "scout", name: "Scout" },
            { id: "critic", name: "Critic" },
          ],
        });
      case "stelis.ListDynamicBotTemplates":
        return json({ templates: [] });
      case "stelis.CreateChannel":
        return created();
    }
    return json({ plugins: [], queuedMessageIds: [] });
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
  await act(async () => MockWebSocket.last.caughtUp());
  await settle();
}

const channels = () =>
  chatRoot().querySelector('section[aria-label="Channels"]');
const form = () => chatRoot().querySelector('form[aria-label="New channel"]');
const subscription = (title: string) =>
  form()!.querySelector(`[role="group"][aria-label="${title}"]`)!;
const createButton = () =>
  [...chatRoot().querySelectorAll("button")].find(
    (node) => node.textContent === "Create channel",
  )!;

async function fill() {
  await click(channels()!.querySelector('button[aria-label="New channel"]'));
  expect(chatRoot().activeElement).toBe(form()!.querySelector("input"));
  await type(form()!.querySelector("input"), "research");
  expect(createButton().disabled).toBe(true);
  await click(subscription("Scout").querySelector('input[type="checkbox"]'));
  await click(subscription("Critic").querySelector('input[type="checkbox"]'));
  await pick(
    subscription("Critic").querySelector('[aria-label="Notify Critic"]')!,
    "Only when mentioned",
  );
}

test("makes a channel of the chosen bots from the Channels section, then opens it", async () => {
  const fetch = server();
  await render();
  expect(channels()).not.toBeNull();
  expect(channels()!.querySelectorAll(".stelis-chat-bot-row")).toHaveLength(0);

  await fill();
  expect(subscription("Critic").textContent).toContain("Only when mentioned");
  await submit(form());

  expect(payloads(fetch, "stelis.CreateChannel")).toEqual([
    {
      name: "research",
      bots: [
        { bot: "scout", notify: "all" },
        { bot: "critic", notify: "mentions" },
      ],
    },
  ]);
  expect(form()).toBeNull();
  await act(async () => {
    MockWebSocket.last.deliver(
      envelope(1, "stelis.ChannelOpened", {
        channelId: "c1",
        name: "research",
        bots: [
          { bot: "scout", notify: "all" },
          { bot: "critic", notify: "mentions" },
        ],
      }),
    );
  });
  await settle();
  expect(
    [...channels()!.querySelectorAll(".stelis-chat-bot-row strong")].map(
      (each) => each.textContent,
    ),
  ).toEqual(["research"]);
  expect(
    chatRoot().querySelector(".stelis-chat-toolbar .stelis-chat-title strong")
      ?.textContent,
  ).toBe("research");
});

test("keeps the form and shows the reason when the server refuses the channel", async () => {
  server(() => rejected('Unknown bot "critic".'));
  await render();

  await fill();
  await submit(form());

  expect(form()).not.toBeNull();
  expect(chatRoot().querySelector('[role="alert"]')?.textContent).toBe(
    'Unknown bot "critic".',
  );
});
