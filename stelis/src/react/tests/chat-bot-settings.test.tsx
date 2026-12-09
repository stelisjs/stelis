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

const button = (label: string) =>
  chatRoot().querySelector<HTMLButtonElement>(
    `.stelis-chat-toolbar button[aria-label="${label}"]`,
  ) ?? undefined;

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
  await click(button("Settings")!);

  expect(button("Settings")!.getAttribute("aria-pressed")).toBe("true");
  expect(
    chatRoot().querySelector(".stelis-chat-side-identity strong")?.textContent,
  ).toBe("Agent");
  expect(chatRoot().querySelector("textarea")).not.toBeNull();
  expect(inputFor("Effort").textContent).toBe("high");
  expect(
    chatRoot().querySelector(".stelis-chat-side button[type=submit]"),
  ).toBeNull();
  await pick(inputFor("Model"), "sonnet");
  await vi.waitFor(() =>
    expect(payloads(fetch, "stelis.UpdateBotSettings")).toEqual([
      { bot: "agent", config: { model: "sonnet", effort: "high" }, version: 2 },
    ]),
  );
  await settle();
  await pick(inputFor("Effort"), "low");
  await submit(chatRoot().querySelector(".stelis-chat-create"));
  await settle();
  expect(payloads(fetch, "stelis.UpdateBotSettings")[1]).toEqual({
    bot: "agent",
    config: { model: "sonnet", effort: "low" },
    version: 3,
  });

  await click(button("Settings")!);
  expect(chatRoot().querySelector(".stelis-chat-side")).toBeNull();
  await click(button("Settings")!);
  expect(inputFor("Model").textContent).toBe("sonnet");
  expect(inputFor("Effort").textContent).toBe("low");
});
