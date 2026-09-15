// @vitest-environment happy-dom
import { act, useState } from "react";
import { afterEach, expect, test, vi } from "vitest";
import { StelisProvider, type Envelope } from "stelisjs/react";
import { click, mount, settle, type Mounted } from "../../test/helpers/react.js";
import { emptyDashboard, foldDashboard } from "../src/fold.ts";
import { Timeline } from "../src/timeline.tsx";

let mounted: Mounted | undefined;
afterEach(async () => {
  await mounted?.unmount();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test("the TanStack table shows newest first and drawer links do not change its rows", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ entries: [], hasMore: false, available: true })),
  );
  const base: Envelope = {
    id: "command",
    kind: "command",
    type: "RebaseBranch",
    payload: { branch: "<script>main</script>", retry: 2, dryRun: false },
    position: 1,
    timestamp: new Date(1000),
    correlationId: "corr-1",
    origin: "server",
    streamId: "$all",
  };
  const state = [
    base,
    {
      ...base,
      id: "dispatch",
      kind: "event" as const,
      type: "stelis.TaskDispatched",
      position: 2,
      timestamp: new Date(2000),
      payload: { taskId: "run", taskType: "rebase", input: {} },
    },
    {
      ...base,
      id: "unrelated",
      kind: "event" as const,
      type: "Unrelated",
      position: 3,
      timestamp: new Date(3000),
      correlationId: "corr-2",
    },
  ].reduce(foldDashboard, emptyDashboard);
  mounted = await mount(
    <StelisProvider url="http://test">
      <Timeline state={state} />
    </StelisProvider>,
  );
  const node = mounted.container;
  const command = node.querySelector('[data-testid="timeline-event-command"]')!;
  const rows = () =>
    [...node.querySelectorAll(".timeline-table > tbody > tr[data-testid]")].map((row) => row.id);
  const before = rows();
  expect(before).toEqual([
    "timeline-event-unrelated",
    "timeline-event-dispatch",
    "timeline-task-run",
    "timeline-event-command",
  ]);
  expect(node.querySelector('[data-testid="timeline-search"]')).toBeNull();
  expect(node.querySelector('[data-testid="timeline-failures"]')).toBeNull();
  expect(command.textContent).not.toContain("server");
  expect(command.querySelector("pre")).toBeNull();
  await click(command);
  const drawer = node.querySelector('[role="dialog"]')!;
  expect(drawer.closest("table")).toBeNull();
  expect(drawer.querySelector("#timeline-drawer-title")?.textContent).toContain("RebaseBranch");
  const payload = drawer.querySelector('[data-testid="timeline-payload-command"]')!;
  expect(JSON.parse(payload.textContent!)).toEqual(base.payload);
  expect(payload.querySelector("script")).toBeNull();
  expect(payload.querySelector(".json-key")?.textContent).toBe('"branch":');
  expect(payload.querySelector(".json-number")?.textContent).toBe("2");
  expect(payload.querySelector(".json-boolean")?.textContent).toBe("false");
  await click(drawer.querySelector(".timeline-related-links summary"));
  await click(drawer.querySelector('a[href="#timeline-event-dispatch"]'));
  expect(
    node.querySelector("#timeline-event-dispatch")?.classList.contains("timeline-highlighted"),
  ).toBe(true);
  expect(drawer.querySelector("#timeline-drawer-title")?.textContent).toContain(
    "stelis.TaskDispatched",
  );
  expect(rows()).toEqual(before);
  await click(drawer.querySelector(".timeline-recorded-data summary"));
  expect(node.querySelectorAll('[data-testid="timeline-envelope-dispatch"]')).toHaveLength(1);

  await click(node.querySelector(".timeline-navigation button"));
  expect(node.querySelector(".timeline-navigation")).toBeNull();
  expect(rows()).toEqual(before);
  await act(async () => {
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  });
  expect(node.querySelector('[role="dialog"]')).toBeNull();
  expect(document.activeElement).toBe(
    node.querySelector("#timeline-event-dispatch .timeline-open"),
  );
});

test("a compact run row names the command while its drawer organizes context and output", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ entries: [], hasMore: false, available: true })),
  );
  const command =
    "node scripts/summarize.ts --prompt '" + "Read the notes carefully.\n".repeat(15) + "'";
  const trigger: Envelope = {
    id: "trigger",
    kind: "command",
    type: "SummarizeNotes",
    payload: {},
    position: 1,
    timestamp: new Date(1000),
    correlationId: "corr-1",
    origin: "cli",
    streamId: "$all",
  };
  const state = [
    trigger,
    {
      ...trigger,
      id: "dispatch",
      kind: "event" as const,
      type: "stelis.TaskDispatched",
      position: 2,
      causationId: "trigger",
      origin: "workflow:summarizeNotes",
      timestamp: new Date(1200),
      payload: {
        taskId: "run",
        taskType: "stelis.workflow.step",
        input: { workflow: "summarizeNotes", command },
      },
    },
    {
      ...trigger,
      id: "done",
      kind: "event" as const,
      type: "stelis.TaskSucceeded",
      position: 3,
      timestamp: new Date(2000),
      taskId: "run",
      payload: { taskId: "run", data: {} },
    },
  ].reduce(foldDashboard, emptyDashboard);
  mounted = await mount(
    <StelisProvider url="http://test">
      <Timeline state={state} />
    </StelisProvider>,
  );
  const row = mounted.container.querySelector('[data-testid="timeline-task-run"]')!;
  expect(row.querySelectorAll("td")[1].textContent).toBe("Task run");
  expect(row.querySelector(".timeline-open")?.getAttribute("aria-label")).toBe(
    `Run "${command}" succeeded`,
  );
  expect(row.querySelector(".timeline-shell-command")?.textContent).toHaveLength(100);
  expect(row.querySelector(".timeline-shell-command")?.textContent).toMatch(/…$/);
  expect(row.querySelector(".timeline-row-outcome")?.textContent).toBe("succeeded");
  expect(row.querySelector(".timeline-open")?.getAttribute("aria-expanded")).toBe("false");
  expect(row.textContent).not.toContain("summarizeNotes");
  expect(row.querySelector(".timeline-facts")).toBeNull();
  await click(row.querySelector(".timeline-open"));
  const drawer = mounted.container.querySelector('[role="dialog"]')!;
  expect(drawer.querySelector(".timeline-facts")?.textContent).toContain("WorkflowsummarizeNotes");
  expect(drawer.querySelector(".timeline-facts")?.textContent).toContain(
    "Triggered by#1 SummarizeNotes",
  );
  expect(drawer.querySelector(".timeline-facts")?.textContent).toContain(
    "Completed1970-01-01T00:00:02.000Z",
  );
  expect(drawer.querySelector('[data-testid="timeline-log-run"]')).not.toBeNull();
  expect(drawer.querySelector('[data-testid="timeline-command"] code')?.textContent).toBe(command);
  await click(drawer.querySelector('[aria-label="Close details"]'));
  expect(mounted.container.querySelector('[role="dialog"]')).toBeNull();
  expect(
    mounted.container.querySelector('[data-testid="timeline-event-trigger"] td:nth-child(2)')
      ?.textContent,
  ).toContain("Command");
});

test("large histories mount only visible rows and defer closed related links", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ entries: [], hasMore: false, available: true })),
  );
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  const base: Envelope = {
    id: "event-0",
    kind: "event",
    type: "Recorded",
    payload: {},
    position: 1,
    timestamp: new Date(0),
    correlationId: "large-history",
    origin: "server",
    streamId: "$all",
  };
  const state = Array.from({ length: 1_000 }, (_, index): Envelope => ({
    ...base,
    id: `event-${index}`,
    position: index + 1,
    timestamp: new Date(index * 1_000),
    payload: { index },
  })).reduce(foldDashboard, emptyDashboard);
  let append!: (event: Envelope) => void;
  function LargeTimeline() {
    const [visibleState, setVisibleState] = useState(state);
    append = (event) => setVisibleState((current) => foldDashboard(current, event));
    return <Timeline state={visibleState} />;
  }

  mounted = await mount(
    <StelisProvider url="http://test">
      <LargeTimeline />
    </StelisProvider>,
  );
  const table = mounted.container.querySelector(".timeline-table")!;
  const renderedRows = table.querySelectorAll("tbody > tr[data-testid]");
  expect(table.getAttribute("aria-rowcount")).toBe("1000");
  expect(renderedRows.length).toBeGreaterThan(0);
  expect(renderedRows.length).toBeLessThan(100);

  await click(renderedRows[0]);
  const related = mounted.container.querySelector(".timeline-related-links")!;
  expect(related.querySelector("summary")?.textContent).toBe("Related events and runs");
  expect(related.querySelectorAll("a")).toHaveLength(0);

  await click(related.querySelector("summary"));
  vi.mocked(window.scrollTo).mockClear();
  await click(related.querySelector('a[href="#timeline-event-event-0"]'));
  await settle(2);
  expect(window.scrollTo).toHaveBeenCalledWith(expect.objectContaining({ behavior: "auto" }));
  expect(
    JSON.parse(
      mounted.container.querySelector('[data-testid="timeline-payload-event-0"]')!.textContent!,
    ),
  ).toEqual({ index: 0 });

  const newest = {
    ...base,
    id: "event-1000",
    position: 1_001,
    timestamp: new Date(1_000_000),
    payload: { index: 1_000 },
  };
  await act(async () => append(newest));
  expect(table.getAttribute("aria-rowcount")).toBe("1000");
  await click(mounted.container.querySelector('[data-testid="timeline-pending"]'));
  expect(table.getAttribute("aria-rowcount")).toBe("1001");
  await click(mounted.container.querySelector(".timeline-related-links summary"));
  await click(mounted.container.querySelector('a[href="#timeline-event-event-1000"]'));
  expect(
    mounted.container
      .querySelector("#timeline-event-event-1000")
      ?.classList.contains("timeline-highlighted"),
  ).toBe(true);

  await click(mounted.container.querySelector('[aria-label="Close details"]'));
  expect(document.activeElement).toBe(
    mounted.container.querySelector("#timeline-event-event-1000 .timeline-open"),
  );
});

test("new rows wait behind a bar until the user chooses to show them", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ entries: [], hasMore: false, available: true })),
  );
  const first: Envelope = {
    id: "first",
    kind: "event",
    type: "First",
    payload: {},
    position: 1,
    timestamp: new Date(1_000),
    correlationId: "buffered",
    origin: "server",
    streamId: "$all",
  };
  let append!: (...events: Envelope[]) => void;
  function BufferedTimeline() {
    const [state, setState] = useState(() => foldDashboard(emptyDashboard, first));
    append = (...events) => setState((current) => events.reduce(foldDashboard, current));
    return <Timeline state={state} />;
  }

  mounted = await mount(
    <StelisProvider url="http://test">
      <BufferedTimeline />
    </StelisProvider>,
  );
  await settle(1);
  await act(async () =>
    append(
      { ...first, id: "second", type: "Second", position: 2, timestamp: new Date(2_000) },
      { ...first, id: "third", type: "Third", position: 3, timestamp: new Date(3_000) },
    ),
  );

  const table = mounted.container.querySelector(".timeline-table")!;
  expect(table.getAttribute("aria-rowcount")).toBe("1");
  expect(mounted.container.querySelector('[data-testid="timeline-event-second"]')).toBeNull();
  const pending = mounted.container.querySelector('[data-testid="timeline-pending"]')!;
  expect(pending.textContent).toContain("2 new rows happened in the meantime");

  await click(pending);
  expect(table.getAttribute("aria-rowcount")).toBe("3");
  expect(mounted.container.querySelector('[data-testid="timeline-event-third"]')).not.toBeNull();
  expect(mounted.container.querySelector('[data-testid="timeline-pending"]')).toBeNull();
});
