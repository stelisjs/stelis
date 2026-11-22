// @vitest-environment happy-dom

import { StrictMode, useEffect, useState } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import {
  envelope,
  MockWebSocket,
} from "../../../test/helpers/mock-web-socket.js";
import {
  click,
  mount,
  settle,
  type Mounted,
} from "../../../test/helpers/react.js";
import {
  ADD_ITEM,
  App,
  ITEM_ADDED,
} from "../../../test/fixtures/react-app/App.tsx";
import { tokenProtocol } from "../../shared/live-stream.js";
import { SERVED_UI } from "../../shared/served-ui.js";
import { StelisProvider, useStelisClient } from "../provider.js";

const realFetch = globalThis.fetch;
let mounted: Mounted | undefined;

function text(testid: string): string {
  return (
    mounted?.container.querySelector(`[data-testid="${testid}"]`)
      ?.textContent ?? ""
  );
}

function items(): string[] {
  return [
    ...(mounted?.container.querySelectorAll('[data-testid="items"] li') ?? []),
  ].map((li) => li.textContent ?? "");
}

const item = (position: number, name: string) =>
  envelope(position, ITEM_ADDED, { name });

function Listener() {
  const client = useStelisClient();
  useEffect(() => client.subscribe(() => {}), [client]);
  return null;
}

beforeEach(() => {
  MockWebSocket.install();
});

afterEach(async () => {
  await mounted?.unmount();
  mounted = undefined;
  globalThis.fetch = realFetch;
});

test("shows a loading state until the stream is caught up", async () => {
  mounted = await mount(<App url="http://stelis.test" />);
  expect(text("status")).toBe("Loading…");

  MockWebSocket.last.deliver(item(1, "a"));
  MockWebSocket.last.caughtUp();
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

  expect(MockWebSocket.instances).toHaveLength(1);
});

test("the provider's token reaches the handshake, and a new one the next connection", async () => {
  function Signed() {
    const [token, setToken] = useState("first");
    return (
      <StelisProvider url="http://stelis.test" token={async () => token}>
        <Listener />
        <button onClick={() => setToken("second")}>Sign in again</button>
      </StelisProvider>
    );
  }
  mounted = await mount(<Signed />);
  await settle();
  expect(MockWebSocket.last.protocols).toEqual([
    "stelis",
    tokenProtocol("first"),
  ]);

  await click(mounted.container.querySelector("button"));
  expect(MockWebSocket.instances).toHaveLength(1);
  vi.useFakeTimers();
  try {
    MockWebSocket.last.drop();
    await vi.advanceTimersByTimeAsync(500);
  } finally {
    vi.useRealTimers();
  }
  expect(MockWebSocket.last.protocols).toEqual([
    "stelis",
    tokenProtocol("second"),
  ]);
});

test("unmounting the provider closes the connection", async () => {
  const node = await mount(<App url="http://stelis.test" />);
  const source = MockWebSocket.last;
  await node.unmount();

  expect(source.closed).toBe(true);
});

test("survives React's development double-mount", async () => {
  mounted = await mount(
    <StrictMode>
      <App url="http://stelis.test" />
    </StrictMode>,
  );

  expect(MockWebSocket.last.closed).toBe(false);
  MockWebSocket.last.deliver(item(1, "a"), item(2, "b"));
  MockWebSocket.last.caughtUp();
  await settle();

  expect(items()).toEqual(["a", "b"]);
});

test("a command is sent with the app's origin", async () => {
  const seen: unknown[] = [];
  globalThis.fetch = vi.fn(
    async (_input: RequestInfo | URL, init?: RequestInit) => {
      seen.push(JSON.parse(String(init?.body)));
      const command = {
        ...envelope(1, ADD_ITEM, { name: "from ui" }),
        kind: "command",
      };
      return Response.json({ command, status: "done", caused: [] });
    },
  ) as typeof fetch;

  mounted = await mount(<App url="http://stelis.test" />);
  MockWebSocket.last.caughtUp();
  await settle();
  await click(mounted.container.querySelector("button"));
  await settle();

  expect(seen).toEqual([
    { type: ADD_ITEM, payload: { name: "from ui" }, origin: "ui:items" },
  ]);
});

test("a hook outside the provider says so", async () => {
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  await expect(mount(<Listener />)).rejects.toThrow(
    /inside an <StelisProvider>/,
  );
  errors.mockRestore();
});

test("a served page without an API URL calls its own origin", async () => {
  const host = globalThis as unknown as Record<string, unknown>;
  host[SERVED_UI] = { snapshot: "./ui/app" };
  try {
    mounted = await mount(
      <StelisProvider>
        <Listener />
      </StelisProvider>,
    );
    expect(location.origin).toMatch(/^http/);
    expect(MockWebSocket.last.url).toBe(
      `${location.origin.replace(/^http/, "ws")}/api/stream?kinds=event&kinds=command&snapshot=.%2Fui%2Fapp`,
    );
  } finally {
    delete host[SERVED_UI];
  }
});
