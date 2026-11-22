// @vitest-environment happy-dom
import { useState } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { ChatFieldOptions, fieldOptionsLabels } from "../chat-field-options.js";
import { StelisProvider } from "../provider.js";
import { ChatShadow } from "../chat-shadow.js";
import { chatRoot } from "./chat-test-root.js";
import { MockWebSocket } from "../../../test/helpers/mock-web-socket.js";
import {
  click,
  mount,
  settle,
  type Mounted,
} from "../../../test/helpers/react.js";
import { systemRequest } from "./system-fetch.js";

let mounted: Mounted | undefined;
beforeEach(() => MockWebSocket.install());
afterEach(async () => {
  await mounted?.unmount();
  vi.unstubAllGlobals();
});
const labels = { ...fieldOptionsLabels, loading: "Loading…" };
const source = { plugin: "discord", source: "channels", label: "Channel" };
const general = { value: "10", label: "First server / #general" };
const news = { value: "11", label: "First server / #news" };
const help = { value: "20", label: "Second server / #help" };
const channel = () =>
  chatRoot().querySelector('[aria-label="Channel"]') as HTMLButtonElement;
const option = (text: string) =>
  [...chatRoot().querySelectorAll('[role="option"]')].find(
    (node) => node.textContent === text,
  ) ?? null;
const button = (label: string) =>
  [...chatRoot().querySelectorAll("button")].find(
    (node) => node.textContent === label,
  ) ?? null;
async function choose(text: string) {
  await click(channel());
  await settle();
  await click(option(text));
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
async function render(value = "", { invalid = false, required = false } = {}) {
  const change = vi.fn();
  function Field() {
    const [current, setCurrent] = useState(value);
    return (
      <ChatFieldOptions
        id="channel"
        source={source}
        value={current}
        required={required}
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

test("lists the channels by name and saves the chosen channel ID", async () => {
  mockApi();
  const change = await render();
  expect(channel().getAttribute("role")).toBe("combobox");
  expect(channel().textContent).toBe(labels.chooseFieldOption);
  await choose(help.label);
  expect(change).toHaveBeenLastCalledWith("20");
  expect(channel().textContent).toBe(help.label);
});

test("shows the saved channel by name without changing the value", async () => {
  mockApi();
  const change = await render("10");
  expect(channel().textContent).toBe(general.label);
  expect(change).not.toHaveBeenCalled();
});

test("an optional field can be cleared and a required one cannot", async () => {
  mockApi();
  const change = await render("10");
  await choose(labels.noFieldOption);
  expect(change).toHaveBeenLastCalledWith("");
  expect(channel().textContent).toBe(labels.chooseFieldOption);
  await mounted?.unmount();
  await render("10", { required: true });
  await click(channel());
  await settle();
  expect(option(labels.noFieldOption)).toBeNull();
});

test("keeps a saved ID through lookup errors and supports retry and empty lists", async () => {
  const fetch = mockApi();
  fetch.mockResolvedValue(
    Response.json(
      { error: { message: "Set the Discord token first." } },
      { status: 400 },
    ),
  );
  const change = await render("10");
  expect(channel().textContent).toBe("10");
  expect(change).not.toHaveBeenCalled();
  await click(channel());
  await settle();
  expect(chatRoot().querySelector('[role="alert"]')?.textContent).toContain(
    "Set the Discord token",
  );
  expect(option("10")?.getAttribute("aria-selected")).toBe("true");
  fetch.mockResolvedValue(Response.json({ options: [] }));
  await click(button(labels.retryFieldOptions));
  await settle();
  expect(chatRoot().querySelector('[role="alert"]')).toBeNull();
  expect(chatRoot().textContent).toContain(labels.noFieldOptions);
  expect(channel().textContent).toBe("10");
  expect(change).not.toHaveBeenCalled();
});

test("exposes its invalid state on the named trigger", async () => {
  mockApi();
  await render("", { invalid: true });
  expect(channel().getAttribute("aria-invalid")).toBe("true");
});
