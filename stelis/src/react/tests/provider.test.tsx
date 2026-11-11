// @vitest-environment happy-dom

import { StrictMode, useEffect } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { envelope, MockEventSource } from "../../../test/helpers/mock-event-source.js";
import { click, mount, settle, type Mounted } from "../../../test/helpers/react.js";
import { ADD_ITEM, App, ITEM_ADDED } from "../../../test/fixtures/react-app/App.tsx";
import { SERVED_UI } from "../../shared/served-ui.js";
import { StelisProvider, useStelisClient } from "../provider.js";

const realFetch = globalThis.fetch;
let mounted: Mounted | undefined;

function text(testid: string): string {
  return mounted?.container.querySelector(`[data-testid="${testid}"]`)?.textContent ?? "";
}

function items(): string[] {
  return [...(mounted?.container.querySelectorAll('[data-testid="items"] li') ?? [])].map(
    (li) => li.textContent ?? "",
  );
}

const item = (position: number, name: string) => envelope(position, ITEM_ADDED, { name });

function Listener() {
  const client = useStelisClient();
  useEffect(() => client.subscribe(() => {}), [client]);
  return null;
}

beforeEach(() => {
  MockEventSource.install();
});

afterEach(async () => {
  await mounted?.unmount();
  mounted = undefined;
  globalThis.fetch = realFetch;
});

test("shows a loading state until the stream is caught up", async () => {
  mounted = await mount(<App url="http://stelis.test" />);
  expect(text("status")).toBe("Loading…");

  MockEventSource.last.deliver(item(1, "a"));
  MockEventSource.last.caughtUp();
  await settle();

  expect(items()).toEqual(["a"]);
});

test("every listener under one provider shares its connection", async () => {
  mounted = await mount(
    <StelisProvider url="http://stelis.test">
      <Listener />
      <Listener />
    </StelisProvider>,
  );

  expect(MockEventSource.instances).toHaveLength(1);
});

test("unmounting the provider closes the connection", async () => {
  const node = await mount(<App url="http://stelis.test" />);
  const source = MockEventSource.last;
  await node.unmount();

  expect(source.closed).toBe(true);
});

test("survives React's development double-mount", async () => {
  mounted = await mount(
    <StrictMode>
      <App url="http://stelis.test" />
    </StrictMode>,
  );

  expect(MockEventSource.last.closed).toBe(false);
  MockEventSource.last.deliver(item(1, "a"), item(2, "b"));
  MockEventSource.last.caughtUp();
  await settle();

  expect(items()).toEqual(["a", "b"]);
});

test("a command is sent with the app's origin", async () => {
  const seen: unknown[] = [];
  globalThis.fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    seen.push(JSON.parse(String(init?.body)));
    const command = { ...envelope(1, ADD_ITEM, { name: "from ui" }), kind: "command" };
    return Response.json({ command, status: "done", caused: [] });
  }) as typeof fetch;

  mounted = await mount(<App url="http://stelis.test" />);
  MockEventSource.last.caughtUp();
  await settle();
  await click(mounted.container.querySelector("button"));
  await settle();

  expect(seen).toEqual([{ type: ADD_ITEM, payload: { name: "from ui" }, origin: "ui:items" }]);
});

test("a hook outside the provider says so", async () => {
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  await expect(mount(<Listener />)).rejects.toThrow(/inside an <StelisProvider>/);
  errors.mockRestore();
});

test("a page served by the UI host connects to the server it was served against", async () => {
  const host = globalThis as unknown as Record<string, unknown>;
  host[SERVED_UI] = { url: "http://served.test" };
  try {
    mounted = await mount(
      <StelisProvider>
        <Listener />
      </StelisProvider>,
    );
    expect(MockEventSource.last.url).toBe(
      "http://served.test/api/events/stream?kinds=event&kinds=command",
    );
  } finally {
    delete host[SERVED_UI];
  }
});
