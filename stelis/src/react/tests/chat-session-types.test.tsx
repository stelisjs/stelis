// @vitest-environment happy-dom

import { chatRoot, pick } from "./chat-test-root.js";
import { act } from "react";
import { Storage } from "happy-dom";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { envelope, MockEventSource } from "../../../test/helpers/mock-event-source.js";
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
  SessionTerminal: ({ runId, running }: { runId: string; running: boolean }) => (
    <div data-terminal={runId} data-running={running} />
  ),
}));

let mounted: Mounted | undefined;
beforeEach(() => {
  MockEventSource.install();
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
    model: { type: "string", enum: ["fable", "opus", "sonnet", "haiku"], title: "Model" },
    effort: { type: "string", enum: ["low", "medium", "high", "xhigh", "max"], title: "Effort" },
  },
  required: ["prompt"],
};

const types = [
  {
    id: "implement",
    name: "Implement issue",
    settings: {
      configurable,
      config: { prompt: "Implement {{issueNum}}.", model: "opus" },
      version: 0,
    },
  },
  {
    id: "review",
    name: "Review",
    settings: { configurable, config: { prompt: "Review {{issueNum}}." }, version: 0 },
  },
];

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

function server() {
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith("/api/session-types")) {
      return json({ sessionTypes: types });
    }
    if (url.endsWith("/api/session-types/implement/settings")) {
      return json({ configurable, ...JSON.parse(String(init!.body)), version: 1 });
    }
    if (url.endsWith("/api/bots")) {
      return json({ bots: [] });
    }
    return json({ plugins: [], queuedMessageIds: [] });
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

const started = (position: number, runId: string, session: Record<string, unknown>) =>
  envelope(position, "stelis.RunStarted", {
    runId,
    runType: "stelis.step",
    tags: { commandId: "c", handler: "RunAgentSession", command: "claude", session },
  });

const deliver = (...events: ReturnType<typeof envelope>[]) =>
  act(async () => {
    MockEventSource.last.deliver(...events);
    await settle();
  });

const sessions = () => chatRoot().querySelector('[aria-label="Sessions"]');
const group = (name: string) => sessions()?.querySelector(`[role="group"][aria-label="${name}"]`);
const rows = (name: string) =>
  [...(group(name)?.querySelectorAll(".stelis-chat-session-row") ?? [])].map(
    (row) => row.textContent,
  );
const inputFor = (text: string) => {
  const label = [...chatRoot().querySelectorAll("label")].find((node) =>
    node.textContent?.startsWith(text),
  )!;
  return chatRoot().getElementById(label.htmlFor)!;
};
const button = (text: string) =>
  [...chatRoot().querySelectorAll("button")].find((node) => node.textContent === text);

async function render() {
  mounted = await mount(
    <StelisProvider url="http://stelis.test">
      <Chat open bots={[{ bot: "notes", title: "Notes", entries: [], catchingUp: false }]} />
    </StelisProvider>,
  );
  await waitFor(() => Boolean(group("Review")));
}

test("lists every session type under Sessions below the bots, each with its sessions newest first", async () => {
  server();
  await render();
  await deliver(
    started(1, "r1", { id: "s1", type: "implement", title: "25 Edit started issues" }),
    envelope(2, "stelis.SessionTurnEnded", { runId: "r1", sessionId: "s1" }),
    started(3, "r2", { id: "s2", type: "implement", title: "35 Agent sessions by type" }),
  );

  const sidebar = chatRoot().querySelector(".stelis-chat-sidebar")!;
  const headers = [...sidebar.querySelectorAll(".stelis-chat-list-header strong")];
  expect(headers.map((header) => header.textContent)).toEqual(["Bots", "Sessions"]);
  expect(
    [...sessions()!.querySelectorAll(".stelis-chat-session-type-row")].map(
      (row) => row.textContent,
    ),
  ).toEqual(["Implement issue", "Review"]);
  expect(rows("Implement issue")).toEqual([
    expect.stringMatching(/^35 Agent sessions by typeworking · \d+d$/),
    expect.stringMatching(/^25 Edit started issuesidle · \d+d$/),
  ]);
  expect(rows("Review")).toEqual([]);

  await deliver(
    envelope(4, "stelis.StepExited", { runId: "r1", exitCode: 143 }),
    started(5, "r3", { id: "s1", type: "commit", title: "25 Edit started issues" }),
    envelope(6, "stelis.SessionTurnEnded", { runId: "r3", sessionId: "s1" }),
    envelope(7, "stelis.StepExited", { runId: "r2", exitCode: 0 }),
  );
  expect(rows("Implement issue")).toEqual([
    expect.stringMatching(/^35 Agent sessions by typeended · /),
    expect.stringMatching(/^25 Edit started issuesidle · /),
  ]);
});

test("a session type opens its settings in the main pane, with no chat, and saves them", async () => {
  const fetch = server();
  await render();

  await click(group("Implement issue")!.querySelector(".stelis-chat-session-type-row"));
  expect(chatRoot().querySelector(".stelis-chat-title strong")?.textContent).toBe(
    "Implement issue · Settings",
  );
  expect(chatRoot().querySelector(".stelis-chat-compose")).toBeNull();
  expect(chatRoot().querySelector(".stelis-chat-back")).toBeNull();
  expect(button("Cancel")).toBeUndefined();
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
    config: { prompt: "Implement {{issueNum}}.", model: "opus", effort: "high" },
    version: 0,
  });

  await click(chatRoot().querySelector(".stelis-chat-bot-row"));
  expect(chatRoot().querySelector(".stelis-chat-compose")).not.toBeNull();
  await click(group("Implement issue")!.querySelector(".stelis-chat-session-type-row"));
  expect(inputFor("Effort").textContent).toBe("high");
});

test("a session opens its Claude Code terminal", async () => {
  server();
  await render();
  await deliver(started(1, "r1", { id: "s1", type: "review", title: "25 Edit started issues" }));
  await click(group("Review")!.querySelector(".stelis-chat-session-row"));
  await act(async () =>
    MockEventSource.terminals.publish({ terminals: [{ runId: "r1", status: "running" }] }),
  );
  const terminal = chatRoot().querySelector("[data-terminal]");
  expect(terminal?.getAttribute("data-terminal")).toBe("r1");
  expect(terminal?.getAttribute("data-running")).toBe("true");
  expect(chatRoot().querySelector(".stelis-chat-title strong")?.textContent).toBe(
    "25 Edit started issues",
  );
  expect(chatRoot().querySelector(".stelis-chat-title small")?.textContent).toBe(
    "Review · working",
  );
  expect(group("Review")!.querySelector('[aria-current="true"]')).not.toBeNull();
});

test("an app without session types shows no Sessions category", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) =>
      url.endsWith("/api/session-types")
        ? json({ sessionTypes: [] })
        : json({ bots: [], plugins: [] }),
    ),
  );
  mounted = await mount(
    <StelisProvider url="http://stelis.test">
      <Chat open bots={[{ bot: "notes", title: "Notes", entries: [], catchingUp: false }]} />
    </StelisProvider>,
  );
  await settle();
  expect(sessions()).toBeNull();
});
