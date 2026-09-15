// @vitest-environment happy-dom
import { act, useState } from "react";
import { afterEach, expect, test, vi } from "vitest";
import { StelisProvider } from "stelisjs/react";
import { click, mount, type Mounted } from "../../test/helpers/react.js";
import { useTimelineOutput } from "../src/timeline-output.ts";

let mounted: Mounted | undefined;
afterEach(async () => {
  await mounted?.unmount();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
const entry = (id: string) => ({
  id,
  taskId: "run",
  chunk: `line ${id}`,
  recordedAt: "2026-09-08T00:00:00Z",
});
const page = (ids: string[], hasMore = false) =>
  Response.json({ entries: ids.map(entry), hasMore, available: true });
function Probe() {
  const [path, setPath] = useState("/api/logs/entries");
  const output = useTimelineOutput(path);
  return (
    <>
      <pre>{JSON.stringify(output)}</pre>
      <button onClick={output.loadOlder}>older</button>
      <button onClick={() => setPath("/api/logs/entries?task=other")}>scope</button>
    </>
  );
}
async function start() {
  vi.useFakeTimers();
  mounted = await mount(
    <StelisProvider url="http://test">
      <Probe />
    </StelisProvider>,
  );
}
const state = () => JSON.parse(mounted!.container.querySelector("pre")!.textContent!);
const press = async (text: string) =>
  click(
    [...mounted!.container.querySelectorAll("button")].find(
      (button) => button.textContent === text,
    )!,
  );
const tick = async () =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(1000);
  });

test("merges older pages and drains a live burst without duplicates or missing IDs", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(page(["4", "3"], true))
    .mockResolvedValueOnce(page(["2", "1"]))
    .mockResolvedValueOnce(page(["5", "6"], true))
    .mockResolvedValueOnce(page(["7"]))
    .mockImplementation(async () => page([]));
  vi.stubGlobal("fetch", fetch);
  await start();
  await press("older");
  expect(fetch.mock.calls[1][0]).toContain("before=3");
  expect(state().hasMore).toBe(false);
  await tick();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(10);
  });
  expect(fetch.mock.calls[2][0]).toContain("after=4");
  expect(fetch.mock.calls[3][0]).toContain("after=6");
  expect(
    state()
      .entries.map((item: { id: string }) => item.id)
      .sort(),
  ).toEqual(["1", "2", "3", "4", "5", "6", "7"]);
});

test("failures retain data and the next poll continues from the same cursor", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(page(["1"]))
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce(page(["2"]));
  vi.stubGlobal("fetch", fetch);
  await start();
  await tick();
  expect(state().error).toBe("offline");
  expect(state().entries.map((item: { id: string }) => item.id)).toEqual(["1"]);
  await tick();
  expect(fetch.mock.calls[2][0]).toContain("after=1");
  expect(state().error).toBeUndefined();
  expect(state().entries).toHaveLength(2);
});

test("changing scope cancels an old response before it can overwrite the new scope", async () => {
  let resolveOld!: (response: Response) => void;
  const fetch = vi
    .fn()
    .mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          resolveOld = resolve;
        }),
    )
    .mockResolvedValueOnce(page(["99"]));
  vi.stubGlobal("fetch", fetch);
  await start();
  await press("scope");
  expect(fetch.mock.calls[0][1].signal.aborted).toBe(true);
  await act(async () => resolveOld(page(["1"])));
  expect(state().entries.map((item: { id: string }) => item.id)).toEqual(["99"]);
});
