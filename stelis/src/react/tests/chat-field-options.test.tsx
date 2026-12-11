// @vitest-environment happy-dom
import { useState } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import {
  ChatFieldOptionList,
  ChatFieldOptions,
  fieldOptionsLabels,
} from "../chat-field-options.js";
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

const servers = { source: "servers", label: "Servers" };
const playwright = {
  value: "playwright",
  label: "Playwright",
  description: "Drives a browser",
};
const mail = { value: "mail", label: "Mail" };
const rows = () =>
  [...chatRoot().querySelectorAll('[aria-label="Servers"] li')].map((row) => [
    row.querySelector("strong")?.textContent,
    row.querySelector("small")?.textContent,
    row.querySelector('[role="checkbox"]')?.getAttribute("aria-checked"),
  ]);
const tick = (label: string) =>
  click(
    [...chatRoot().querySelectorAll('[aria-label="Servers"] label')]
      .find((row) => row.querySelector("strong")?.textContent === label)
      ?.querySelector('input[type="checkbox"]') ?? null,
  );
function mockServers(options = [playwright, mail]) {
  const fetch = vi.fn(async (url: string) => {
    const request = systemRequest(url);
    if (
      request?.type === "stelis.ReadPluginOptions" &&
      request.payload.plugin === undefined &&
      request.payload.source === "servers"
    ) {
      return Response.json({ options });
    }
    throw new Error(`Unexpected request ${url}`);
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}
async function renderList(value: string[] = []) {
  const change = vi.fn();
  function Field() {
    const [current, setCurrent] = useState(value);
    return (
      <ChatFieldOptionList
        id="servers"
        source={servers}
        value={current}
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

test("a list shows each of the app's options with its description and saves the ticked values", async () => {
  mockServers();
  const change = await renderList();
  expect(rows()).toEqual([
    ["Playwright", "Drives a browser", "false"],
    ["Mail", undefined, "false"],
  ]);
  await tick("Mail");
  await tick("Playwright");
  expect(change).toHaveBeenLastCalledWith(["mail", "playwright"]);
  await tick("Mail");
  expect(change).toHaveBeenLastCalledWith(["playwright"]);
  expect(rows().map(([, , ticked]) => ticked)).toEqual(["true", "false"]);
});

test("a list keeps a ticked value its source no longer gives, so it can be unticked", async () => {
  mockServers([mail]);
  const change = await renderList(["playwright", "mail"]);
  expect(rows()).toEqual([
    ["Mail", undefined, "true"],
    ["playwright", undefined, "true"],
  ]);
  await tick("playwright");
  expect(change).toHaveBeenLastCalledWith(["mail"]);
  expect(rows()).toEqual([["Mail", undefined, "true"]]);
});

test("a list reads its options again each time it is shown", async () => {
  const fetch = mockServers([mail]);
  await renderList();
  await mounted?.unmount();
  fetch.mockResolvedValue(Response.json({ options: [mail, playwright] }));
  await renderList();
  expect(rows().map(([label]) => label)).toEqual(["Mail", "Playwright"]);
});

test("a list keeps its ticked values through a lookup error, retries, and says when there is nothing to tick", async () => {
  const fetch = mockServers();
  fetch.mockResolvedValue(
    Response.json(
      { error: { message: "The library folder is missing." } },
      { status: 400 },
    ),
  );
  const change = await renderList(["mail"]);
  expect(chatRoot().querySelector('[role="alert"]')?.textContent).toContain(
    "The library folder is missing.",
  );
  expect(rows()).toEqual([["mail", undefined, "true"]]);
  fetch.mockResolvedValue(Response.json({ options: [] }));
  await click(button(labels.retryFieldOptions));
  await settle();
  expect(chatRoot().querySelector('[role="alert"]')).toBeNull();
  expect(chatRoot().textContent).toContain(labels.noFieldOptions);
  fetch.mockResolvedValue(Response.json({ options: [mail] }));
  await click(button(labels.retryFieldOptions));
  await settle();
  expect(rows()).toEqual([["Mail", undefined, "true"]]);
  expect(button(labels.retryFieldOptions)).toBeNull();
  expect(change).not.toHaveBeenCalled();
});
