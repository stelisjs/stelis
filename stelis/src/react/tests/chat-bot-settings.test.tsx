// @vitest-environment happy-dom

import { chatRoot, pick } from "./chat-test-root.js";
import { Storage } from "happy-dom";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { MockWebSocket } from "../../../test/helpers/mock-web-socket.js";
import {
  click,
  mount,
  settle,
  submit,
  type Mounted,
} from "../../../test/helpers/react.js";
import { Chat, StelisProvider } from "../index.js";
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

const settings = {
  configurable: {
    type: "object",
    properties: {
      model: {
        type: "string",
        enum: ["opus", "sonnet"],
        default: "opus",
        title: "Model",
      },
      effort: {
        type: "string",
        enum: ["low", "high"],
        default: "low",
        title: "Effort",
      },
    },
  },
  config: { model: "opus", effort: "high" },
  version: 2,
};

const inputFor = (text: string) => {
  const label = [...chatRoot().querySelectorAll("label")].find(
    (node) => node.textContent === text,
  )!;
  return chatRoot().getElementById(label.htmlFor)!;
};

const button = (text: string) =>
  [...chatRoot().querySelectorAll("button")].find(
    (node) => node.textContent === text,
  )!;

test("edits a configured bot's settings from its conversation header", async () => {
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    const request = systemRequest(url, init);
    if (request?.type === "stelis.ListBots") {
      return json({
        bots: [{ id: "agent", name: "Agent", settings }, { id: "plain" }],
      });
    }
    if (request?.type === "stelis.UpdateBotSettings") {
      return done({ ...settings, config: request.payload.config, version: 3 });
    }
    return json({ plugins: [] });
  });
  vi.stubGlobal("fetch", fetch);
  mounted = await mount(
    <StelisProvider url="http://stelis.test">
      <Chat
        open
        bots={[
          { bot: "agent", title: "Agent", entries: [], catchingUp: false },
          { bot: "plain", title: "Plain", entries: [], catchingUp: false },
        ]}
      />
    </StelisProvider>,
  );
  await settle();

  await click(chatRoot().querySelectorAll(".stelis-chat-bot-row")[1]!);
  expect(button("Settings")).toBeUndefined();
  await click(chatRoot().querySelectorAll(".stelis-chat-bot-row")[0]!);
  await click(button("Settings"));

  expect(
    chatRoot().querySelector(".stelis-chat-title strong")?.textContent,
  ).toBe("Agent · Settings");
  expect(inputFor("Effort").textContent).toBe("high");
  await pick(inputFor("Model"), "sonnet");
  await submit(chatRoot().querySelector(".stelis-chat-create"));

  expect(payloads(fetch, "stelis.UpdateBotSettings")).toEqual([
    { bot: "agent", config: { model: "sonnet", effort: "high" }, version: 2 },
  ]);
  expect(chatRoot().querySelector("textarea")).not.toBeNull();

  await click(button("Settings"));
  expect(inputFor("Model").textContent).toBe("sonnet");
});
