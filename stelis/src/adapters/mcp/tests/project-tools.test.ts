import { expect, test } from "vite-plus/test";
import { z } from "zod";
import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import {
  command,
  buildCommandRegistry,
  buildQueryRegistry,
  query,
} from "../../../core/eventsourcing/definitions/command.js";
import { createLogGetState } from "../../../core/eventsourcing/services/get-state.js";
import { Queries } from "../../../core/eventsourcing/services/queries.js";
import {
  event,
  buildEventRegistry,
} from "../../../core/eventsourcing/definitions/event.js";
import { EventLog } from "../../../core/eventsourcing/services/event-log.js";
import {
  defineHandler,
  defineProcessManager,
} from "../../../core/runs/definitions/reaction.js";
import { ReactionRouter } from "../../../core/runs/services/reaction-router.js";
import type { RunService } from "../../../core/runs/services/run-service.js";
import {
  createStelisServer,
  type StelisServerDeps,
} from "../../http/express/app.js";
import type { StelisMcpConfig } from "../../../core/config/services/mcp-tools.js";
import { mcpMount } from "../../../platforms/node/start.js";
import { stelisEvents } from "../../../core/system/events/stelis-events.js";
import {
  AnswerStage,
  FinishStage,
} from "../../../core/system/commands/stelis-commands.js";
import { MemoryStore } from "../../../testing/memory-store.js";
import { STELIS_MCP_PROTOCOL_VERSION } from "../tools.js";
import { validateMcpTools } from "../../../core/config/services/mcp-tools.js";

function serveMcp(deps: StelisServerDeps & { mcp?: StelisMcpConfig }) {
  return createStelisServer(deps, [
    mcpMount({ ...deps, router: deps.reactions }),
  ]);
}

test("a query tool is read-only and answers with its result, appending nothing", async () => {
  const store = new MemoryStore();
  const events = buildEventRegistry({ ...stelisEvents, Saved });
  const log = new EventLog({ store, registry: events, commands: new Map() });
  const Count = query("Count", z.object({ of: z.string() }), {
    result: z.object({ count: z.number() }),
  });
  const queries = new Queries({
    queries: buildQueryRegistry({ Count }),
    handlers: [
      defineHandler({
        trigger: Count,
        handler: async ({ payload }) => ({ count: payload.of.length }),
      }),
    ],
    getState: createLogGetState(log),
  });
  const server = serveMcp({
    log,
    queries,
    mcp: { tools: [Count] },
    runService: {} as RunService,
  });
  const port = await server.listen(0);
  const client = new Client(
    { name: "project-tools-test", version: "1" },
    { versionNegotiation: { mode: { pin: STELIS_MCP_PROTOCOL_VERSION } } },
  );
  try {
    await client.connect(
      new StreamableHTTPClientTransport(
        new URL(`http://127.0.0.1:${port}/mcp`),
      ),
    );
    const { tools } = await client.listTools();
    expect(
      tools.find((tool) => tool.name === "Count")?.annotations,
    ).toMatchObject({
      readOnlyHint: true,
      idempotentHint: true,
    });

    const counted = await client.callTool({
      name: "Count",
      arguments: { of: "tiles" },
    });
    expect(counted.isError).not.toBe(true);
    expect(counted.structuredContent).toEqual({ result: { count: 5 } });
    expect(store.committed).toEqual([]);
  } finally {
    await client.close();
    await server.close();
  }
});

const Save = command(
  "Save",
  z
    .object({
      label: z
        .string()
        .min(1)
        .describe("Label to save")
        .transform((value) => `${value}!`),
    })
    .describe("Save a label."),
);
const Saved = event("Saved", z.object({ label: z.string() }));
test("discovers and invokes project commands without a bot or routing arguments", async () => {
  const store = new MemoryStore();
  const events = buildEventRegistry({ ...stelisEvents, Saved });
  const commands = buildCommandRegistry({ Save });
  const log = new EventLog({ store, registry: events, commands });
  const handler = defineHandler({
    trigger: Save,
    async handler({ payload }, { emit }) {
      if (payload.label === "reject!") {
        throw new Error("Rejected label");
      }
      await emit(Saved.create(payload));
      return { label: payload.label };
    },
  });
  const router = new ReactionRouter({
    log,
    handlers: [handler],
    executor: {
      run: async () => {
        throw new Error("No steps in this test");
      },
      kill: async () => {},
    },
  });
  await router.start();
  const server = serveMcp({
    log,
    reactions: router,
    mcp: { tools: [Save] },
    runService: {} as RunService,
  });
  const port = await server.listen(0);
  const client = new Client(
    { name: "project-tools-test", version: "1" },
    {
      versionNegotiation: { mode: { pin: STELIS_MCP_PROTOCOL_VERSION } },
    },
  );
  try {
    await client.connect(
      new StreamableHTTPClientTransport(
        new URL(`http://127.0.0.1:${port}/mcp`),
      ),
    );
    const { tools } = await client.listTools();
    const save = tools.find((tool) => tool.name === "Save")!;
    expect(save.description).toBe("Save a label.");
    expect(save.inputSchema).toMatchObject({
      type: "object",
      properties: {
        label: { type: "string", minLength: 1, description: "Label to save" },
      },
      required: ["label"],
    });
    expect(save.inputSchema.properties).not.toHaveProperty("runId");
    expect(save.inputSchema.properties).not.toHaveProperty("channelId");
    expect(save.inputSchema.properties).not.toHaveProperty("input");

    const saved = await client.callTool({
      name: "Save",
      arguments: { label: "hello" },
    });
    expect(saved.isError).not.toBe(true);
    expect(saved.structuredContent).toMatchObject({
      status: "done",
      result: { label: "hello!" },
      caused: [
        expect.objectContaining({
          type: "Saved",
          payload: { label: "hello!" },
        }),
      ],
    });
    const row = store.committed.find((row) => row.type === "Save")!;
    expect(row.metadata).toMatchObject({ origin: "mcp" });
    expect(row.payload).toEqual({ label: "hello!" });
    const beforeInvalid = store.committed.length;
    const invalid = await client.callTool({
      name: "Save",
      arguments: { label: 7 },
    });
    expect(invalid.isError).toBe(true);
    expect(store.committed).toHaveLength(beforeInvalid);
    const rejected = await client.callTool({
      name: "Save",
      arguments: { label: "reject" },
    });
    expect(rejected.structuredContent).toMatchObject({
      status: "rejected",
      reason: "Rejected label",
    });
  } finally {
    await client.close();
    await server.close();
    await router.stop();
  }
});

test("finishStage and answerStage send the stage commands for the connection's run", async () => {
  const store = new MemoryStore();
  const log = new EventLog({
    store,
    registry: buildEventRegistry(stelisEvents),
    commands: buildCommandRegistry({ FinishStage, AnswerStage }),
  });
  const router = new ReactionRouter({
    log,
    handlers: [
      defineHandler({ trigger: FinishStage, handler: async () => ({}) }),
      defineHandler({
        trigger: AnswerStage,
        handler: async () => {
          throw new Error("The stage does not wait for an answer.");
        },
      }),
    ],
    executor: {
      run: async () => {
        throw new Error("No steps in this test");
      },
      kill: async () => {},
    },
  });
  await router.start();
  const server = serveMcp({
    log,
    reactions: router,
    runService: {} as RunService,
  });
  const routerless = serveMcp({ log, runService: {} as RunService });
  const clients: Client[] = [];
  const connect = async (port: number) => {
    const client = new Client(
      { name: "stage-tools-test", version: "1" },
      { versionNegotiation: { mode: { pin: STELIS_MCP_PROTOCOL_VERSION } } },
    );
    clients.push(client);
    await client.connect(
      new StreamableHTTPClientTransport(
        new URL(`http://127.0.0.1:${port}/mcp`),
        { requestInit: { headers: { "X-Stelis-Run-Id": "session-1" } } },
      ),
    );
    return client;
  };
  try {
    const client = await connect(await server.listen(0));
    const { tools } = await client.listTools();
    expect(
      tools.find((tool) => tool.name === "finishStage")?.inputSchema,
    ).toMatchObject({
      type: "object",
      properties: { message: { type: "string" } },
    });
    expect(
      tools.find((tool) => tool.name === "answerStage")?.inputSchema,
    ).toMatchObject({
      type: "object",
      required: ["workflowRunId", "stepId", "message"],
    });

    const finished = await client.callTool({
      name: "finishStage",
      arguments: { message: "cv.typ is written" },
    });
    expect(finished.isError).not.toBe(true);
    expect(finished.structuredContent).toMatchObject({ status: "done" });
    const sent = store.committed.find((row) => row.type === FinishStage.name)!;
    expect(sent.payload).toEqual({ message: "cv.typ is written" });
    expect(sent.metadata).toMatchObject({ origin: "mcp", runId: "session-1" });

    const answered = await client.callTool({
      name: "answerStage",
      arguments: {
        workflowRunId: "run-1",
        stepId: "step-1",
        message: "The classic one.",
      },
    });
    expect(answered.structuredContent).toMatchObject({
      status: "rejected",
      reason: "The stage does not wait for an answer.",
    });
    const answer = store.committed.find(
      (row) => row.type === AnswerStage.name,
    )!;
    expect(answer.payload).toEqual({
      workflowRunId: "run-1",
      stepId: "step-1",
      message: "The classic one.",
    });
    expect(answer.metadata).toMatchObject({ runId: "session-1" });

    const before = store.committed.length;
    const invalid = await client.callTool({
      name: "answerStage",
      arguments: { workflowRunId: "run-1", message: "The classic one." },
    });
    expect(invalid.isError).toBe(true);
    expect(store.committed).toHaveLength(before);

    const unrouted = await connect(await routerless.listen(0));
    const refused = await unrouted.callTool({
      name: "finishStage",
      arguments: {},
    });
    expect(refused.isError).toBe(true);
    expect(refused.content).toEqual([
      expect.objectContaining({
        text: expect.stringContaining("no_command_router"),
      }),
    ]);
    expect(store.committed).toHaveLength(before);
  } finally {
    await Promise.all(clients.map((client) => client.close()));
    await server.close();
    await routerless.close();
    await router.stop();
  }
});

test("rejects duplicate, reserved, invalid and non-object project tool contracts", () => {
  expect(() => validateMcpTools([Save, Save])).toThrow(/declared twice/);
  expect(() =>
    validateMcpTools([command("stelis_get_run", z.object({}))]),
  ).toThrow(/cannot start with/);
  expect(() =>
    validateMcpTools([command("not a tool name", z.object({}))]),
  ).toThrow(/MCP tool name/);
  expect(() => validateMcpTools([command("Scalar", z.string())])).toThrow(
    /object input/,
  );
});

test("rejects a project tool that is not a command or a query", () => {
  const onSaved = defineProcessManager({ trigger: Saved, async handler() {} });
  // @ts-expect-error A process manager is not a tool.
  expect(() => validateMcpTools([onSaved])).toThrow(
    "MCP tools must be commands or queries.",
  );
});
