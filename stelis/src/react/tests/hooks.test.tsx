// @vitest-environment happy-dom

import { StrictMode, useState } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { envelope, MockEventSource } from "../../../test/helpers/mock-event-source.js";
import { click, mount, settle, type Mounted } from "../../../test/helpers/react.js";
import { App, foldItems, ITEM_ADDED, type Item } from "../../../test/fixtures/react-app/App.tsx";
import type { Envelope } from "../../event-store/event.js";
import { StelisProvider, useStelis, useProjection } from "../index.js";

const realFetch = globalThis.fetch;

let renders = 0;
let mounted: Mounted | undefined;

function Items() {
  renders++;
  const { state, catchingUp } = useProjection(foldItems, [] as Item[]);
  return (
    <p data-testid="items">
      {catchingUp ? "catching-up" : "live"}:{state.map((item) => item.name).join(",")}
    </p>
  );
}

function text(node: Mounted, testid: string): string {
  return node.container.querySelector(`[data-testid="${testid}"]`)?.textContent ?? "";
}

const item = (position: number, name: string): Partial<Envelope> =>
  envelope(position, ITEM_ADDED, { name });

beforeEach(() => {
  MockEventSource.install();
  renders = 0;
});

afterEach(async () => {
  await mounted?.unmount();
  mounted = undefined;
  globalThis.fetch = realFetch;
});

test("folds the stream in order through the reducer", async () => {
  mounted = await mount(
    <StelisProvider url="http://stelis.test">
      <Items />
    </StelisProvider>,
  );
  MockEventSource.last.deliver(item(1, "a"), item(2, "b"), item(3, "c"));
  MockEventSource.last.caughtUp();
  await settle();

  expect(text(mounted, "items")).toBe("live:a,b,c");
});

test("ignores an event the reducer does not care about", async () => {
  mounted = await mount(
    <StelisProvider url="http://stelis.test">
      <Items />
    </StelisProvider>,
  );
  MockEventSource.last.deliver(item(1, "a"), envelope(2, "SomethingElse"), item(3, "b"));
  await settle();

  expect(text(mounted, "items")).toBe("catching-up:a,b");
});

test("drops a command from the fold unless the projection asks for them", async () => {
  function Both() {
    const { state } = useProjection(foldItems, [] as Item[], { kinds: ["event", "command"] });
    return <p data-testid="both">{state.map((item) => item.name).join(",")}</p>;
  }
  mounted = await mount(
    <StelisProvider url="http://stelis.test" kinds={["event", "command"]}>
      <Items />
      <Both />
    </StelisProvider>,
  );
  MockEventSource.last.deliver(
    item(1, "a"),
    { ...item(2, "sent"), kind: "command" },
    item(3, "b"),
  );
  await settle();

  expect(text(mounted, "items")).toBe("catching-up:a,b");
  expect(text(mounted, "both")).toBe("a,sent,b");
});

test("renders once for a burst of history events", async () => {
  mounted = await mount(
    <StelisProvider url="http://stelis.test">
      <Items />
    </StelisProvider>,
  );
  const initialRenders = renders;

  MockEventSource.last.deliver(
    ...Array.from({ length: 200 }, (_, i) => item(i + 1, `item-${i}`)),
  );
  await settle();

  expect(text(mounted, "items")).toContain("item-199");
  expect(renders - initialRenders).toBe(1);
});

test("the catch-up marker costs one more render, and live events one each", async () => {
  mounted = await mount(
    <StelisProvider url="http://stelis.test">
      <Items />
    </StelisProvider>,
  );
  MockEventSource.last.deliver(item(1, "a"), item(2, "b"));
  await settle();
  const afterHistory = renders;

  MockEventSource.last.caughtUp();
  await settle();
  expect(renders - afterHistory).toBe(1);

  MockEventSource.last.deliver(item(3, "c"));
  await settle();
  expect(renders - afterHistory).toBe(2);
  expect(text(mounted, "items")).toBe("live:a,b,c");
});

test("a reconnect that repeats events does not fold them twice", async () => {
  mounted = await mount(
    <StelisProvider url="http://stelis.test">
      <Items />
    </StelisProvider>,
  );
  MockEventSource.last.deliver(item(1, "a"), item(2, "b"));
  await settle();

  MockEventSource.last.deliver(item(1, "a"), item(2, "b"), item(3, "c"));
  await settle();

  expect(text(mounted, "items")).toBe("catching-up:a,b,c");
});

test("two projections share one connection and fold independently", async () => {
  function Count() {
    const { state } = useProjection(
      (n: number, event: Envelope) => (event.type === ITEM_ADDED ? n + 1 : n),
      0,
    );
    return <p data-testid="count">{state}</p>;
  }

  mounted = await mount(
    <StelisProvider url="http://stelis.test">
      <Items />
      <Count />
    </StelisProvider>,
  );
  MockEventSource.last.deliver(item(1, "a"), item(2, "b"));
  await settle();

  expect(MockEventSource.instances).toHaveLength(1);
  expect(text(mounted, "items")).toBe("catching-up:a,b");
  expect(text(mounted, "count")).toBe("2");
});

test("an inline reducer survives an unrelated re-render without refolding", async () => {
  function Inline() {
    const [nudges, setNudges] = useState(0);
    const { state } = useProjection(
      (names: string[], event: Envelope) =>
        event.type === ITEM_ADDED ? [...names, (event.payload as { name: string }).name] : names,
      [] as string[],
    );
    return (
      <>
        <p data-testid="inline">{state.join(",")}</p>
        <button data-testid="nudge" onClick={() => setNudges(nudges + 1)} />
      </>
    );
  }

  mounted = await mount(
    <StelisProvider url="http://stelis.test">
      <Inline />
    </StelisProvider>,
  );
  MockEventSource.last.deliver(item(1, "a"));
  await settle();

  // A new reducer identity every render: the fold must not start over.
  await click(mounted.container.querySelector('[data-testid="nudge"]'));
  MockEventSource.last.deliver(item(2, "b"));
  await settle();

  expect(text(mounted, "inline")).toBe("a,b");
});

test("unmounting the provider closes the connection", async () => {
  const node = await mount(
    <StelisProvider url="http://stelis.test">
      <Items />
    </StelisProvider>,
  );
  const source = MockEventSource.last;
  await node.unmount();

  expect(source.closed).toBe(true);
});

// Development's double-mount tears the provider's effects down and sets them up
// again. A client that treated `close()` as terminal would leave every UI stuck
// on its loading state for the whole dev session.
test("survives React's development double-mount", async () => {
  mounted = await mount(
    <StrictMode>
      <StelisProvider url="http://stelis.test">
        <Items />
      </StelisProvider>
    </StrictMode>,
  );

  expect(MockEventSource.last.closed).toBe(false);
  MockEventSource.last.deliver(item(1, "a"), item(2, "b"));
  MockEventSource.last.caughtUp();
  await settle();

  expect(text(mounted, "items")).toBe("live:a,b");
});

test("a new provider url restarts the fold instead of appending to it", async () => {
  function Switcher() {
    const [url, setUrl] = useState("http://first.test");
    return (
      <>
        <StelisProvider url={url}>
          <Items />
        </StelisProvider>
        <button data-testid="switch" onClick={() => setUrl("http://second.test")} />
      </>
    );
  }

  mounted = await mount(<Switcher />);
  MockEventSource.last.deliver(item(1, "a"), item(2, "b"));
  await settle();
  expect(text(mounted, "items")).toBe("catching-up:a,b");

  await click(mounted.container.querySelector('[data-testid="switch"]'));
  expect(MockEventSource.instances).toHaveLength(2);
  MockEventSource.last.deliver(item(1, "x"));
  await settle();

  // Only what the second server has, not the first server's events plus it.
  expect(text(mounted, "items")).toBe("catching-up:x");
});

test("a hook outside the provider says so", async () => {
  // React logs the thrown error itself; the assertion is on the message.
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  await expect(mount(<Items />)).rejects.toThrow(/inside an <StelisProvider>/);
  errors.mockRestore();
});

test("useStelis emits with the app's origin and surfaces the server's issues", async () => {
  const seen: unknown[] = [];
  globalThis.fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    seen.push(JSON.parse(String(init?.body)));
    return new Response(
      JSON.stringify({
        error: { code: "invalid_payload", message: "bad", details: [{ path: ["name"] }] },
      }),
      { status: 400, headers: { "content-type": "application/json" } },
    );
  }) as typeof fetch;

  let rejection: unknown;
  function Emitter() {
    const { emit } = useStelis();
    return (
      <button
        data-testid="emit"
        onClick={() => {
          void emit({ type: ITEM_ADDED, payload: { name: "x" } }).catch((err: unknown) => {
            rejection = err;
          });
        }}
      />
    );
  }

  mounted = await mount(
    <StelisProvider url="http://stelis.test" app="items">
      <Emitter />
    </StelisProvider>,
  );
  await click(mounted.container.querySelector('[data-testid="emit"]'));
  await settle();

  expect(seen).toEqual([{ type: ITEM_ADDED, payload: { name: "x" }, origin: "ui:items" }]);
  expect(rejection).toMatchObject({ status: 400, details: [{ path: ["name"] }] });
});

test("the fixture app shows a loading state until it is caught up", async () => {
  mounted = await mount(<App url="http://stelis.test" />);
  expect(text(mounted, "status")).toBe("Loading…");

  MockEventSource.last.deliver(item(1, "a"));
  MockEventSource.last.caughtUp();
  await settle();

  expect(text(mounted, "items")).toBe("a");
});
