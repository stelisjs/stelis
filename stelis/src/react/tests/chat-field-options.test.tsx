// @vitest-environment happy-dom
import { useState } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { ChatFieldOptions, fieldOptionsLabels } from "../chat-field-options.js";
import { StelisProvider } from "../provider.js";
import { ChatShadow } from "../chat-shadow.js";
import { chatRoot } from "./chat-test-root.js";
import { MockEventSource } from "../../../test/helpers/mock-event-source.js";
import { click, mount, settle, type, type Mounted } from "../../../test/helpers/react.js";
import { systemRequest } from "./system-fetch.js";

let mounted: Mounted | undefined;
beforeEach(() => MockEventSource.install());
afterEach(async () => {
  await mounted?.unmount();
  vi.unstubAllGlobals();
});
const labels = { ...fieldOptionsLabels, loading: "Loading…" };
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
    const request = systemRequest(url);
    if (
      request?.type === "stelis.ReadPluginOptions" &&
      request.payload.plugin === "discord" &&
      request.payload.source === "channels"
    ) {
      return Response.json({ options });
    }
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
async function render(value = "", invalid = false) {
  const change = vi.fn();
  function Field() {
    const [current, setCurrent] = useState(value);
    return (
      <ChatFieldOptions
        id="channel"
        source={source}
        value={current}
        invalid={invalid}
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

test("keeps saved values through lookup errors and supports retry, empty lists, and typed IDs", async () => {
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
  await type(channel(), "1234567890");
  expect(change).toHaveBeenLastCalledWith("1234567890");
  expect(channel().value).toBe("1234567890");
});

test("empty searches use field-specific copy", async () => {
  mockApi();
  await render("10");
  await click(channel());
  await type(channel(), "missing-channel");
  await settle();
  expect(chatRoot().textContent).toContain(labels.noMatchingFieldOptions);
});

test("exposes its invalid state on the named input", async () => {
  mockApi();
  await render("", true);
  expect(channel().getAttribute("aria-label")).toBe("Channel");
  expect(channel().getAttribute("aria-invalid")).toBe("true");
});
