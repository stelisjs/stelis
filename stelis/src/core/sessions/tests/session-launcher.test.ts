import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test, vi } from "vite-plus/test";
import { z } from "zod";
import { command, query } from "../../eventsourcing/definitions/command.js";
import { defineHandler } from "../../runs/definitions/reaction.js";
import {
  ReadSessionTitle,
  RunAgentSession,
} from "../../system/commands/stelis-commands.js";
import {
  RunStarted,
  SessionTitled,
  SessionTurnEnded,
  StepExited,
} from "../../system/events/stelis-events.js";
import {
  testApp,
  type TestApp,
  type TestAppOptions,
  type TestStep,
} from "../../../testing/test-app.js";
import {
  sessionCommand,
  type RunAgentSessionOptions,
} from "../services/session-launcher.js";
import {
  readSessionTitleHandler,
  runAgentSessionHandler,
} from "../handlers/session-handlers.js";
import { local } from "../../config/definitions/api.js";
import type { AgentsConfig } from "../../config/definitions/agents.js";

const Lookup = query("Lookup", z.object({}));
const Saved = command("Saved", z.object({}));

const access = { tools: [Lookup], flags: ["--add-dir", "/tmp/logs"] };

const config = {
  api: local({ db: "postgres://unused" }),
  events: {},
  commands: { Lookup, Saved },
  mcp: { tools: [Lookup] },
  handlers: [
    defineHandler({ trigger: Lookup, handler: async () => ({}) }),
    defineHandler({ trigger: Saved, handler: async () => {} }),
    runAgentSessionHandler,
    readSessionTitleHandler,
  ],
};

const STELIS_URL = "http://stelis.test";

let app: TestApp;
let ran: TestStep[];

afterEach(async () => {
  await app.stop();
});

async function started(
  script: (step: TestStep) => Record<string, unknown> | Promise<never>,
  titles?: TestAppOptions["titles"],
  agents?: AgentsConfig,
) {
  ran = [];
  app = await testApp(agents === undefined ? config : { ...config, agents }, {
    steps: (step) => {
      ran.push(step);
      return script(step);
    },
    titles,
    appPath: (path) => (path.startsWith("/") ? path : `/app/${path}`),
  });
}

const pending = () => new Promise<never>(() => {});

const nth = (n: number) =>
  vi.waitFor(() => ran[n - 1] ?? expect.fail(`no step ${n} yet`));

const run = (options: Partial<RunAgentSessionOptions> = {}) =>
  app.send(
    RunAgentSession.create({
      agent: "claude",
      prompt: "Fix issue 1.",
      cwd: "/work",
      tools: [Lookup.name],
      flags: access.flags,
      ...options,
    }),
  );

const sessionTags = async () =>
  (await app.events())
    .filter((entry) => RunStarted.is(entry))
    .map((entry) => entry.payload.tags);

test("a session starts with the call's prompt, tools and flags, and ends at its turn end", async () => {
  await started(pending);
  const working = run({ tags: { issueNum: 1 } });
  const step = await nth(1);

  expect(step.command).toBe(
    sessionCommand(STELIS_URL, step.runId, access, [
      "--session-id",
      step.runId,
      "Fix issue 1.",
    ]),
  );
  expect(step.command).toContain("--add-dir /tmp/logs --session-id");
  expect(step.command).toContain("mcp__stelis__Lookup");
  expect(step.command).toContain(
    `${STELIS_URL}/api/runs/${step.runId}/turn-end`,
  );
  expect(step.command).toContain(
    `${STELIS_URL}/api/runs/${step.runId}/turn-start`,
  );
  expect(step.cwd).toBe("/work");
  expect(await sessionTags()).toMatchObject([
    {
      issueNum: 1,
      handler: RunAgentSession.name,
      session: { id: step.runId, prompt: "Fix issue 1." },
    },
  ]);

  await app.endTurn(step.runId, "Fixed it.");
  expect(await working).toMatchObject({
    status: "done",
    result: {
      outcome: "done",
      message: "Fixed it.",
      sessionId: step.runId,
      runId: step.runId,
      entry: { type: SessionTurnEnded.name },
    },
  });
});

const titled = async () =>
  (await app.events())
    .filter((entry) => SessionTitled.is(entry))
    .map((entry) => entry.payload);

test("a running session's title is read on a schedule and recorded each time it changes", async () => {
  let title: string | undefined;
  await started(pending, { interval: 10, title: async () => title });
  void run();
  const step = await nth(1);

  title = "Fix issue 1";
  await vi.waitFor(async () =>
    expect(await titled()).toEqual([
      { runId: step.runId, sessionId: step.runId, title },
    ]),
  );
  title = "Fix the parser";
  await vi.waitFor(async () =>
    expect((await titled()).map((entry) => entry.title)).toEqual([
      "Fix issue 1",
      "Fix the parser",
    ]),
  );
});

test("a session's title is read at its turn end and when its process exits", async () => {
  const read = vi.fn(async (sessionId: string) => `Session ${sessionId}`);
  await started(pending, { interval: 3_600_000, title: read });
  void run();
  const opened = await nth(1);
  const reads = async () =>
    (await app.events())
      .filter((entry) => ReadSessionTitle.is(entry))
      .map(({ runId }) => runId);

  await app.endTurn(opened.runId);
  await vi.waitFor(async () => expect(await reads()).toEqual([opened.runId]));
  await vi.waitFor(async () =>
    expect(await titled()).toEqual([
      {
        runId: opened.runId,
        sessionId: opened.runId,
        title: `Session ${opened.runId}`,
      },
    ]),
  );

  void run({ prompt: "Go on.", resume: opened.runId });
  await nth(2);
  await vi.waitFor(async () =>
    expect(await reads()).toEqual([opened.runId, opened.runId]),
  );
  expect(await titled()).toHaveLength(1);
});

test("without titles, no session title is read", async () => {
  await started(pending);
  void run();
  const step = await nth(1);
  await app.endTurn(step.runId);
  await app.settled();
  expect((await app.events()).some((entry) => ReadSessionTitle.is(entry))).toBe(
    false,
  );
});

test("a session refuses a tool that mcp.tools does not list", async () => {
  await started(pending);
  expect(await run({ tools: ["Nope"] })).toMatchObject({
    status: "rejected",
    reason: 'Tool "Nope" must be listed in mcp.tools.',
  });
});

test("a session turns Claude's options into arguments ahead of its flags, with paths from the app's root", async () => {
  await started(pending);
  void run({
    model: "haiku",
    effort: "low",
    permissionMode: "plan",
    pluginDirs: ["plugin"],
    mcpConfig: ["/target/.mcp.json"],
    allowedTools: ["Read", "Bash(git:*)"],
  });
  const step = await nth(1);

  expect(step.command).toBe(
    sessionCommand(
      STELIS_URL,
      step.runId,
      {
        tools: [Lookup],
        flags: [
          "--model",
          "haiku",
          "--effort",
          "low",
          "--permission-mode",
          "plan",
          "--plugin-dir",
          "/app/plugin",
          "--mcp-config",
          "/target/.mcp.json",
          "--allowedTools",
          "Read,Bash(git:*)",
          ...access.flags,
        ],
      },
      ["--session-id", step.runId, "Fix issue 1."],
    ),
  );
  expect((await sessionTags())[0]?.["session"]).toEqual({
    id: step.runId,
    prompt: "Fix issue 1.",
    model: "haiku",
    effort: "low",
    permissionMode: "plan",
  });
});

test("a session starts with what the config says for its agent: its own options win, and lists add up", async () => {
  await started(pending, undefined, {
    claude: {
      cwd: "/search",
      model: "opus",
      effort: "medium",
      permissionMode: "dontAsk",
      pluginDirs: ["/app/plugin"],
      mcpConfig: ["/search/.mcp.json"],
      allowedTools: ["Read", "mcp__jobs"],
    },
  });
  void run({ cwd: undefined });
  const plain = await nth(1);
  expect(plain.cwd).toBe("/search");
  expect(plain.command).toContain(
    "--model opus --effort medium --permission-mode dontAsk --plugin-dir /app/plugin --mcp-config /search/.mcp.json --allowedTools Read,mcp__jobs --add-dir /tmp/logs --session-id",
  );
  expect((await sessionTags())[0]?.["session"]).toMatchObject({
    model: "opus",
    effort: "medium",
    permissionMode: "dontAsk",
  });

  void run({
    effort: "high",
    pluginDirs: ["skills"],
    mcpConfig: ["servers.json"],
    allowedTools: ["Bash(git:*)"],
  });
  const own = await nth(2);
  expect(own.cwd).toBe("/work");
  expect(own.command).toContain(
    "--model opus --effort high --permission-mode dontAsk --plugin-dir /app/plugin --plugin-dir /app/skills --mcp-config /search/.mcp.json --mcp-config /app/servers.json --allowedTools 'Read,mcp__jobs,Bash(git:*)' --add-dir /tmp/logs --session-id",
  );
});

test("an empty prompt starts Claude with none", async () => {
  await started(pending);
  void run({ prompt: "" });
  const step = await nth(1);
  expect(step.command).toBe(
    sessionCommand(STELIS_URL, step.runId, access, [
      "--session-id",
      step.runId,
    ]),
  );
  expect((await sessionTags())[0]?.["session"]).not.toHaveProperty("prompt");
});

test("resuming a session kills its previous run and starts a new one under the same session id", async () => {
  await started(pending);
  const first = run();
  const opened = await nth(1);
  await app.endTurn(opened.runId);
  await first;

  const second = run({ prompt: "Go on.", resume: opened.runId });
  const resumed = await nth(2);
  expect(resumed.command).toBe(
    sessionCommand(STELIS_URL, resumed.runId, access, [
      "--resume",
      opened.runId,
      "Go on.",
    ]),
  );
  const entries = await app.events();
  const exited = entries.findIndex((entry) => StepExited.is(entry));
  const restarted = entries.findLastIndex((entry) => RunStarted.is(entry));
  expect(entries[exited]?.payload).toEqual({
    runId: opened.runId,
    exitCode: 143,
  });
  expect(exited).toBeLessThan(restarted);
  expect((await sessionTags())[1]?.["session"]).toMatchObject({
    id: opened.runId,
  });

  await app.endTurn(resumed.runId, "Done.");
  expect((await second).result).toMatchObject({
    outcome: "done",
    message: "Done.",
    sessionId: opened.runId,
    runId: resumed.runId,
  });
});

test("a session can end on an entry its run appends instead of the turn end", async () => {
  await started(pending);
  const working = run({ prompt: "Plan.", endOn: Saved.name });
  const step = await nth(1);
  await app.endTurn(step.runId);
  await app.settled();
  await app.send(Saved.create({}), { runId: step.runId });
  expect((await working).result).toMatchObject({
    outcome: "done",
    entry: { type: Saved.name },
  });
});

test("a session with keepAlive false ends its process with its run", async () => {
  await started(pending);
  const first = run({ prompt: "Plan.", keepAlive: false });
  const opened = await nth(1);
  await app.endTurn(opened.runId);
  await first;

  void run({ prompt: "Go on.", resume: opened.runId });
  await nth(2);

  expect((await app.events()).filter((entry) => StepExited.is(entry))).toEqual(
    [],
  );
});

test("a session may call finishStage without it being in mcp.tools", async () => {
  await started(pending);
  void run({ prompt: "Write it.", tools: [Lookup.name, "finishStage"] });
  const step = await nth(1);

  expect(step.command).toContain("mcp__stelis__finishStage");
  expect(step.command).toContain("mcp__stelis__Lookup");
});

test("a session whose process exits before its turn ends is done on 0 and failed otherwise", async () => {
  await started(({ command }) => ({
    exitCode: command.endsWith("ok") ? 0 : 1,
  }));
  expect((await run({ prompt: "ok" })).result).toMatchObject({
    outcome: "done",
  });
  expect((await run({ prompt: "no" })).result).toMatchObject({
    outcome: "failed",
  });
});

test("the turn hooks record turns of session runs and refuse other runs", async () => {
  await started(pending);
  const { url, close } = await app.serve();
  try {
    void run({ prompt: "Hi." });
    const step = await nth(1);
    const post = (runId: string, path: string, body: unknown = {}) =>
      fetch(`${url}/api/runs/${runId}/${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    expect(
      (await post(step.runId, "turn-start", { prompt: "Hi." })).status,
    ).toBe(200);
    expect(
      (
        await post(step.runId, "turn-end", {
          session_id: step.runId,
          last_assistant_message: "Hello.",
        })
      ).status,
    ).toBe(200);
    expect((await post("nope", "turn-end")).status).toBe(404);
    const turns = (await app.events())
      .filter((entry) => entry.type.startsWith("stelis.SessionTurn"))
      .map(({ type, payload, runId }) => ({ type, payload, runId }));
    expect(turns).toEqual([
      {
        type: "stelis.SessionTurnStarted",
        payload: { runId: step.runId, sessionId: step.runId },
        runId: step.runId,
      },
      {
        type: "stelis.SessionTurnEnded",
        payload: {
          runId: step.runId,
          sessionId: step.runId,
          message: "Hello.",
        },
        runId: step.runId,
      },
    ]);
  } finally {
    await close();
  }
});

test("a session's settings merge with the hooks, permissions and sandbox stelis gives it", async () => {
  await started(pending);
  void run({
    settings: {
      claudeMdExcludes: ["/team/AGENTS.md"],
      permissions: { allow: ["Bash(git:*)"], deny: ["WebFetch"] },
      hooks: { Stop: [{ hooks: [{ type: "command", command: "true" }] }] },
    },
  });
  const step = await nth(1);
  const settings = JSON.parse(
    /--settings '([^']*)'/.exec(step.command)?.[1] ?? "{}",
  );

  expect(settings).toMatchObject({
    claudeMdExcludes: ["/team/AGENTS.md"],
    permissions: {
      allow: ["Bash(git:*)", "mcp__stelis__Lookup"],
      deny: ["WebFetch"],
    },
    sandbox: { network: { allowedDomains: ["stelis.test"] } },
  });
  expect(settings.hooks.Stop).toHaveLength(2);
  expect(settings.hooks.Stop[1].hooks[0].url).toBe(
    `${STELIS_URL}/api/runs/${step.runId}/turn-end`,
  );
  expect(settings.hooks.UserPromptSubmit).toHaveLength(1);
});

test("a session allows a tool whose name has a dot under the name Claude Code gives it", () => {
  const Find = query("catalogue.Find", z.object({}));
  const command = sessionCommand(
    STELIS_URL,
    "run-1",
    { tools: [Find], flags: [] },
    [],
  );

  expect(command).toContain('"mcp__stelis__catalogue_Find"');
  expect(command).not.toContain("mcp__stelis__catalogue.Find");
});

const folders: string[] = [];
afterEach(async () => {
  await Promise.all(
    folders.splice(0).map((folder) => rm(folder, { recursive: true })),
  );
});

async function folderWith(mcpJson: string) {
  const folder = await mkdtemp(join(tmpdir(), "session-folder-"));
  folders.push(folder);
  await writeFile(join(folder, ".mcp.json"), mcpJson);
  return { folder, file: join(folder, ".mcp.json") };
}

test("a session in a folder with a .mcp.json gets its servers after the other configs, read as each session starts", async () => {
  const { folder, file } = await folderWith(
    JSON.stringify({ mcpServers: { playwright: { command: "npx" } } }),
  );
  await started(pending);
  void run({
    cwd: folder,
    mcpConfig: ["servers.json"],
    allowedTools: ["Read"],
  });
  const first = await nth(1);
  expect(first.command).toContain(
    `--mcp-config /app/servers.json --mcp-config ${file} --allowedTools Read,mcp__playwright --add-dir`,
  );

  await writeFile(
    file,
    JSON.stringify({ mcpServers: { playwright: {}, mail: {} } }),
  );
  void run({ cwd: folder, resume: first.runId });
  const resumed = await nth(2);
  expect(resumed.command).toContain(
    `--mcp-config ${file} --allowedTools mcp__playwright,mcp__mail --add-dir`,
  );
});

test("a session starts with the agent's command for its folder and reaches stelis by the agent's host", async () => {
  await started(pending, undefined, {
    claude: {
      command: ({ cwd }) => `box run ${cwd} claude`,
      host: ({ cwd }) => (cwd === "/work" ? "host.box.internal" : undefined),
    },
  });
  void run({ flags: [] });
  const step = await nth(1);

  expect(step.command).toMatch(/^box run \/work claude --mcp-config /);
  expect(step.command).toContain('"url":"http://host.box.internal/mcp"');
  expect(step.command).toContain(
    `"url":"http://host.box.internal/api/runs/${step.runId}/turn-end"`,
  );
  expect(step.command).not.toContain("stelis.test");
});

test("a session starts once the agent has prepared its folder, and not at all when that fails", async () => {
  let prepared!: () => void;
  const prepare = vi.fn(
    () => new Promise<void>((resolve) => (prepared = resolve)),
  );
  await started(pending, undefined, { claude: { prepare } });
  void run({ flags: [] });
  await vi.waitFor(() =>
    expect(prepare).toHaveBeenCalledWith({ cwd: "/work" }),
  );
  expect(ran).toEqual([]);

  prepared();
  await nth(1);

  prepare.mockRejectedValueOnce(new Error("no sandbox"));
  expect(await run({ flags: [] })).toMatchObject({
    status: "rejected",
    reason: expect.stringContaining("no sandbox"),
  });
  expect(ran).toHaveLength(1);
});

test("a session in the agent's directory gets the servers of its .mcp.json", async () => {
  const { folder, file } = await folderWith(
    JSON.stringify({ mcpServers: { jobs: {} } }),
  );
  await started(pending, undefined, { claude: { cwd: folder } });
  void run({ cwd: undefined });
  expect((await nth(1)).command).toContain(
    `--mcp-config ${file} --allowedTools mcp__jobs --add-dir`,
  );
});

test("a server named stelis in the folder leaves the session's own stelis server in place", async () => {
  const { folder } = await folderWith(
    JSON.stringify({
      mcpServers: { stelis: { url: "http://elsewhere" }, playwright: {} },
    }),
  );
  await started(pending);
  void run({ cwd: folder });
  const step = await nth(1);
  expect(step.command).not.toContain("elsewhere");
  expect(step.command).toContain(
    `--mcp-config '{"mcpServers":{"playwright":{}}}' --allowedTools mcp__playwright`,
  );
});

test("a session in a folder whose .mcp.json is not valid JSON does not start, and names the file", async () => {
  const { folder, file } = await folderWith("{");
  await started(pending);
  expect(await run({ cwd: folder })).toMatchObject({
    status: "rejected",
    reason: expect.stringContaining(`${file} is not valid JSON`),
  });
  expect(ran).toEqual([]);
});
