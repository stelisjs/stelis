// @vitest-environment happy-dom
import { useState } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ChatFieldOptions, fieldOptionsLabels } from "../chat-field-options.js";
import { ChatBotTriggers } from "../chat-bot-triggers.js";
import { StelisProvider } from "../provider.js";
import { ChatShadow } from "../chat-shadow.js";
import { chatRoot } from "./chat-test-root.js";
import { MockEventSource } from "../../../test/helpers/mock-event-source.js";
import { click, mount, settle, type, type Mounted } from "../../../test/helpers/react.js";
import type { ChatLabels } from "../chat.js";
import type { BotTrigger } from "../../stelisEvents.js";

let mounted: Mounted | undefined;
beforeEach(() => MockEventSource.install());
afterEach(async () => {
  await mounted?.unmount();
  vi.unstubAllGlobals();
});
const labels = {
  ...fieldOptionsLabels,
  loading: "Loading…",
  noMatches: "No bots found.",
  triggerFilterValue: "Filter value",
  removeTrigger: "Remove trigger",
  triggerCommand: "Command",
  optionalBotSetting: "optional",
} as ChatLabels;
const source = { plugin: "discord", source: "channels", label: "Channel" };
const general = { value: "10", label: "First server / #general" };
const news = { value: "11", label: "First server / #news" };
const help = { value: "20", label: "Second server / #help" };
const input = (label: string) => chatRoot().querySelector(`input[aria-label="${label}"]`);
const channel = () => input("Channel") as HTMLInputElement;
const button = (label: string) =>
  [...chatRoot().querySelectorAll("button")].find((node) => node.textContent === label) ?? null;
async function choose(search: string, option: string) {
  await click(channel());
  await type(channel(), search);
  await settle();
  await click(
    [...chatRoot().querySelectorAll('[role="option"]')].find(
      (node) => node.textContent === option,
    ) ?? null,
  );
}
function mockApi(options = [general, news, help]) {
  const fetch = vi.fn(async (url: string) => {
    if (url.endsWith("/api/plugins/discord/options/channels")) return Response.json({ options });
    throw new Error(`Unexpected request ${url}`);
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}
function mountShadow(children: React.ReactNode) {
  return mount(
    <StelisProvider url="http://stelis.test">
      <ChatShadow>{children}</ChatShadow>
    </StelisProvider>,
  );
}
async function render(value = "") {
  const change = vi.fn();
  function Field() {
    const [current, setCurrent] = useState(value);
    return (
      <ChatFieldOptions
        id="channel"
        source={source}
        value={current}
        disabled={false}
        labels={labels}
        onChange={(value) => {
          change(value);
          setCurrent(value);
        }}
      />
    );
  }
  mounted = await mountShadow(<Field />);
  await settle();
  return change;
}

test("searches by name and saves the channel ID", async () => {
  mockApi();
  const change = await render();
  await choose("help", help.label);
  expect(change).toHaveBeenLastCalledWith("20");
  expect(channel().value).toBe(help.label);
});

test("shows the saved channel by name without changing the value", async () => {
  mockApi();
  const change = await render("10");
  expect(channel().value).toBe(general.label);
  expect(change).not.toHaveBeenCalled();
});

test("keeps saved values through lookup errors and supports retry, empty lists, and typed templates", async () => {
  const fetch = mockApi();
  fetch.mockResolvedValue(
    Response.json({ error: { message: "Set the Discord token first." } }, { status: 400 }),
  );
  const change = await render("10");
  expect(channel().value).toBe("10");
  expect(channel().disabled).toBe(false);
  expect(change).not.toHaveBeenCalled();
  await click(channel());
  await settle();
  expect(chatRoot().querySelector('[role="alert"]')?.textContent).toContain(
    "Set the Discord token",
  );
  fetch.mockResolvedValue(Response.json({ options: [] }));
  await click(button(labels.retryFieldOptions));
  await settle();
  expect(chatRoot().querySelector('[role="alert"]')).toBeNull();
  expect(chatRoot().textContent).toContain(labels.noFieldOptions);
  expect(channel().value).toBe("10");
  await type(channel(), "{{payload.channelId}}");
  expect(change).toHaveBeenLastCalledWith("{{payload.channelId}}");
  expect(channel().value).toBe("{{payload.channelId}}");
});

const fieldSchema = { type: "string", "x-stelis-options": source };
const registry = {
  events: [
    { name: "Received", schema: { properties: { channelId: fieldSchema } } },
    { name: "Reply", schema: {} },
  ],
  commands: [
    { name: "Send", schema: { required: ["channelId"], properties: { channelId: fieldSchema } } },
  ],
};
const incoming = (value: string | string[]): BotTrigger => ({
  kind: "event",
  type: "Received",
  where: { channelId: value },
  message: "{{payload.content}}",
});
const outgoing = (value: string): BotTrigger => ({
  kind: "event",
  type: "Reply",
  send: { type: "Send", payload: { channelId: value } },
});
async function renderEditor(initial: BotTrigger[], reset = initial) {
  const change = vi.fn();
  function Editor() {
    const [triggers, setTriggers] = useState(initial);
    return (
      <>
        <button onClick={() => setTriggers(structuredClone(reset))}>Reset form</button>
        <ChatBotTriggers
          triggers={triggers}
          registry={registry}
          labels={labels}
          disabled={false}
          onChange={(next) => {
            change(next);
            setTriggers(next);
          }}
        />
      </>
    );
  }
  mounted = await mountShadow(<Editor />);
  await settle();
  return change;
}

test.each([
  ["incoming", incoming(""), (trigger: BotTrigger) => trigger.where?.channelId],
  ["outgoing", outgoing(""), (trigger: BotTrigger) => trigger.send?.payload.channelId],
])("trigger editor offers the picker for %s channel fields", async (_, trigger, saved) => {
  mockApi();
  const change = await renderEditor([trigger]);
  await choose("general", general.label);
  expect(saved(change.mock.calls.at(-1)![0][0])).toBe("10");
});

test("editing an any-of filter keeps focus and parses manual JSON arrays", async () => {
  mockApi();
  const change = await renderEditor([incoming(["10", "20"])]);
  const original = channel();
  await click(original);
  await type(original, '["10",');
  expect(chatRoot().activeElement).toBe(original);
  await type(original, '["10","30"]');
  expect(change.mock.calls.at(-1)![0][0].where.channelId).toEqual(["10", "30"]);
});

test("typing into a scalar filter accepts any-of channel IDs", async () => {
  mockApi();
  const change = await renderEditor([incoming("10")]);
  await type(channel(), ' ["10","20"] ');
  expect(change.mock.calls.at(-1)![0][0].where.channelId).toEqual(["10", "20"]);
});

test("removing the first trigger keeps the remaining trigger's typed template", async () => {
  mockApi();
  await renderEditor([incoming("10"), incoming("{{payload.channelId}}")]);
  await click(chatRoot().querySelector('button[aria-label="Remove trigger: Received"]'));
  await settle();
  expect(channel().value).toBe("{{payload.channelId}}");
});

test("form reset restores the saved channel", async () => {
  mockApi();
  await renderEditor([incoming("10")], [incoming("20")]);
  await type(channel(), "{{payload.channelId}}");
  await click(button("Reset form"));
  await settle();
  expect(channel().value).toBe(help.label);
});

test("empty channel searches use field-specific copy", async () => {
  mockApi();
  await renderEditor([incoming("10")]);
  await click(channel());
  await type(channel(), "missing-channel");
  await settle();
  expect(chatRoot().textContent).not.toContain("No bots found.");
  expect(chatRoot().textContent).toContain(labels.noMatchingFieldOptions);
});

test("required send picker has one label and exposes its invalid state", async () => {
  mockApi();
  await renderEditor([outgoing("")]);
  expect(
    [...chatRoot().querySelectorAll("label")].filter((label) => label.htmlFor === channel().id),
  ).toHaveLength(1);
  expect(channel().getAttribute("aria-invalid")).toBe("true");
});
