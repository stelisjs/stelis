// @vitest-environment happy-dom

import { chatRoot, pick } from "./chat-test-root.js";
import { act } from "react";
import { Storage } from "happy-dom";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import {
  envelope,
  MockWebSocket,
} from "../../../test/helpers/mock-web-socket.js";
import {
  click,
  mount,
  settle,
  submit,
  waitFor,
  type Mounted,
} from "../../../test/helpers/react.js";
import { Chat, StelisProvider } from "../index.js";

vi.mock("../terminal.js", () => ({
  SessionTerminal: ({
    runId,
    running,
  }: {
    runId: string;
    running: boolean;
  }) => <div data-terminal={runId} data-running={running} />,
}));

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

const configurable = {
  type: "object",
  properties: {
    prompt: { type: "string", format: "multiline", title: "Prompt" },
    model: {
      type: "string",
      enum: ["fable", "opus", "sonnet", "haiku"],
      title: "Model",
    },
    effort: {
      type: "string",
      enum: ["low", "medium", "high", "xhigh", "max"],
      title: "Effort",
    },
  },
  required: ["prompt"],
};

const types = [
  {
    id: "implement",
    settings: {
      configurable,
      config: { prompt: "Implement {{issueNum}}.", model: "opus" },
      version: 0,
    },
  },
  {
    id: "review",
    settings: {
      configurable,
      config: { prompt: "Review {{issueNum}}." },
      version: 0,
    },
  },
];

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });

function server(sessionTypes = types) {
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith("/api/session-types")) {
      return json({ sessionTypes });
    }
    if (url.endsWith("/api/session-types/implement/settings")) {
      return json({
        configurable,
        ...JSON.parse(String(init!.body)),
        version: 1,
      });
    }
    if (url.includes("/api/queries/stelis.ListBots?")) {
      return json({ bots: [] });
    }
    return json({ plugins: [], queuedMessageIds: [] });
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

const session = (position: number, runId: string, type: string, options = {}) =>
  envelope(position, "stelis.RunStarted", {
    runId,
    runType: "stelis.step",
    tags: {
      handler: "stelis.RunAgentSession",
      command: `claude ${runId}`,
      session: { id: runId, type, ...options },
    },
  });

const cli = (
  position: number,
  runId: string,
  command: string,
  handler = "stelis.ExecuteCliCommand",
) =>
  envelope(position, "stelis.RunStarted", {
    runId,
    runType: "stelis.step",
    tags: { handler, command },
  });

const tagsOf = (started: ReturnType<typeof envelope>) =>
  (started.payload as { tags: Record<string, unknown> }).tags;

const deliver = (...events: ReturnType<typeof envelope>[]) =>
  act(async () => {
    MockWebSocket.last.deliver(...events);
    await settle();
  });

const navigation = (label: string) =>
  chatRoot().querySelector(`.stelis-chat-navigation [aria-label="${label}"]`);
const screen = () => chatRoot().querySelector(".stelis-chat-runs");
const runRows = () => [
  ...(screen()?.querySelectorAll(".stelis-chat-run-row") ?? []),
];
const rows = () =>
  runRows().map((row) => [
    row.querySelector('[role="img"]')?.getAttribute("aria-label"),
    row.querySelector(".stelis-chat-run-name")?.textContent,
    row.querySelector(".stelis-chat-preview")?.textContent,
    row.querySelector(".stelis-chat-run-detail")?.textContent,
  ]);
const title = () =>
  chatRoot().querySelector(".stelis-chat-workspace .stelis-chat-title strong")
    ?.textContent;
const inputFor = (text: string) => {
  const label = [...chatRoot().querySelectorAll("label")].find((node) =>
    node.textContent?.startsWith(text),
  )!;
  return chatRoot().getElementById(label.htmlFor)!;
};
const button = (text: string) =>
  [...chatRoot().querySelectorAll("button")].find(
    (node) => node.textContent === text,
  );

async function mountChat() {
  mounted = await mount(
    <StelisProvider url="http://stelis.test">
      <Chat
        open
        bots={[
          { bot: "notes", title: "Notes", entries: [], catchingUp: false },
        ]}
      />
    </StelisProvider>,
  );
}

test("the runs screen says so when nothing has run yet", async () => {
  server();
  await mountChat();
  await click(navigation("Runs"));
  const status = () => screen()?.querySelector('[role="status"]')?.textContent;
  expect(status()).toBe("loading…");

  await act(async () => MockWebSocket.last.caughtUp());

  expect(runRows()).toEqual([]);
  expect(status()).toBe("No runs yet.");
});

test("lists the runs of both stelis commands in one list, the latest started first, each under its command name", async () => {
  server();
  await mountChat();
  await settle();

  await deliver(
    session(1, "r1", "implement", { model: "opus", effort: "medium" }),
    cli(2, "r2", "pnpm lint"),
    session(3, "r3", "commit"),
    cli(4, "r4", "node merge.ts", "MergeIssue"),
    envelope(5, "stelis.RunStarted", {
      runId: "b1",
      runType: "stelis.bot.session",
      tags: {},
    }),
  );
  await click(navigation("Runs"));

  expect(rows()).toEqual([
    [
      "Claude Code",
      "RunAgentSession",
      expect.stringMatching(/^\d+d$/),
      "commit",
    ],
    [
      "Terminal",
      "ExecuteCliCommand",
      expect.stringMatching(/^\d+d$/),
      "pnpm lint",
    ],
    [
      "Claude Code",
      "RunAgentSession",
      expect.stringMatching(/^\d+d$/),
      "implement · opus · medium",
    ],
  ]);
});

test("groups the runs as in progress, idle and exited, leaving out empty groups", async () => {
  server();
  await mountChat();
  await deliver(
    session(1, "r1", "implement"),
    cli(2, "r2", "pnpm lint"),
    session(3, "r3", "review"),
    session(4, "r4", "commit"),
    session(5, "r5", "fix"),
    envelope(6, "stelis.SessionTurnEnded", { runId: "r1", sessionId: "r1" }),
    envelope(7, "stelis.StepExited", { runId: "r2", exitCode: 0 }),
    envelope(8, "stelis.StepExited", { runId: "r5", exitCode: 0 }),
  );
  await click(navigation("Runs"));
  const groups = () =>
    [...screen()!.querySelectorAll(".stelis-chat-run-group")].map((group) => [
      group.querySelector(".stelis-chat-run-group-title")?.textContent,
      [...group.querySelectorAll(".stelis-chat-run-detail")].map(
        (detail) => detail.textContent,
      ),
    ]);

  expect(groups()).toEqual([
    ["In progress", ["commit", "review"]],
    ["Idle", ["implement"]],
    ["Exited", ["fix", "pnpm lint"]],
  ]);

  await act(async () =>
    MockWebSocket.watching.terminals([
      { runId: "r5", status: "running" },
      { runId: "r3", status: "exited" },
    ]),
  );
  expect(groups()).toEqual([
    ["In progress", ["commit"]],
    ["Idle", ["fix", "implement"]],
    ["Exited", ["review", "pnpm lint"]],
  ]);
});

test("a run opens its terminal", async () => {
  server();
  await mountChat();
  await deliver(session(1, "r1", "review"), cli(2, "r2", "pnpm test"));
  await click(navigation("Runs"));

  await click(runRows()[1]!);
  await act(async () =>
    MockWebSocket.watching.terminals([{ runId: "r1", status: "running" }]),
  );
  const terminal = () => screen()!.querySelector("[data-terminal]");
  expect(terminal()?.getAttribute("data-terminal")).toBe("r1");
  expect(terminal()?.getAttribute("data-running")).toBe("true");
  expect(title()).toBe("review");
  expect(
    screen()!.querySelector(".stelis-chat-workspace .stelis-chat-claude"),
  ).not.toBeNull();

  await click(runRows()[0]!);
  expect(terminal()?.getAttribute("data-terminal")).toBe("r2");
  expect(title()).toBe("pnpm test");
  expect(
    screen()!.querySelector(".stelis-chat-workspace .stelis-chat-run-icon"),
  ).not.toBeNull();
});

test("an open run shows the payload of the command that started it on request", async () => {
  server();
  await mountChat();
  const payload = { sessionType: "review", values: { issueNum: "7" } };
  const started = session(2, "r1", "review");
  await deliver(
    { ...envelope(1, "stelis.RunAgentSession", payload), kind: "command" },
    {
      ...started,
      payload: {
        runId: "r1",
        runType: "stelis.step",
        tags: { ...tagsOf(started), commandId: "e-1" },
      },
    },
    cli(3, "r2", "pnpm test"),
  );
  await click(navigation("Runs"));
  const toggle = () =>
    screen()!.querySelector<HTMLElement>(".stelis-chat-run-payload button");
  const shown = () =>
    screen()!.querySelector(".stelis-chat-run-payload pre")?.textContent;

  await click(runRows()[0]!);
  expect(toggle()).toBeNull();

  await click(runRows()[1]!);
  expect(toggle()!.textContent).toBe("RunAgentSession");
  expect(shown()).toBeUndefined();
  await click(toggle()!);
  expect(JSON.parse(shown()!)).toEqual(payload);
  await click(toggle()!);
  expect(shown()).toBeUndefined();
});

test("a session type's settings are under Settings, and saving them keeps the change", async () => {
  const fetch = server();
  await mountChat();
  await click(navigation("Settings"));
  await waitFor(() => Boolean(button("Session types")));
  await click(button("Session types")!);

  const list = () =>
    [...chatRoot().querySelectorAll(".stelis-chat-session-types button")].map(
      (row) => row.textContent,
    );
  expect(list()).toEqual(["implement", "review"]);
  await click(chatRoot().querySelector(".stelis-chat-session-types button"));
  expect(title()).toBe("implement · Settings");
  const prompt = inputFor("Prompt") as HTMLTextAreaElement;
  expect(prompt.tagName).toBe("TEXTAREA");
  expect(prompt.value).toBe("Implement {{issueNum}}.");
  await pick(inputFor("Effort"), "high");
  await submit(chatRoot().querySelector(".stelis-chat-create"));

  const put = fetch.mock.calls.find(([url]) =>
    url.endsWith("/api/session-types/implement/settings"),
  )!;
  expect(put[1]!.method).toBe("PUT");
  expect(JSON.parse(String(put[1]!.body))).toEqual({
    config: {
      prompt: "Implement {{issueNum}}.",
      model: "opus",
      effort: "high",
    },
    version: 0,
  });

  await click(button("Cancel")!);
  expect(list()).toEqual(["implement", "review"]);
  await click(chatRoot().querySelector(".stelis-chat-session-types button"));
  expect(inputFor("Effort").textContent).toBe("high");
});

test("Settings has no Session types section in an app without session types", async () => {
  server([]);
  await mountChat();
  await click(navigation("Settings"));
  await settle();
  expect(button("Plugins")).toBeDefined();
  expect(button("Session types")).toBeUndefined();
});
