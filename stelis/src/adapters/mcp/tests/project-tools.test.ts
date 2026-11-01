import { expect, test } from "vite-plus/test";
import { z } from "zod";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import {
  command,
  buildCommandRegistry,
  buildQueryRegistry,
  query,
} from "../../../core/events/command.js";
import { createLogFold } from "../../../core/events/fold.js";
import { Queries } from "../../../core/events/queries.js";
import { event, buildEventRegistry } from "../../../core/events/event.js";
import { EventLog } from "../../../core/events/event-log.js";
import { defineHandler, defineWorkflow } from "../../../core/runs/workflow.js";
import { WorkflowRouter } from "../../../core/runs/workflow-router.js";
import type { RunService } from "../../../core/runs/run-service.js";
import { createStelisServer, type StelisServerDeps } from "../../http/app.js";
import type { StelisMcpConfig } from "../../../core/config/mcp-tools.js";
import { mcpMount } from "../../../main/start.js";
import { stelisEvents } from "../../../core/system/stelis-events.js";
import { MemoryStore } from "../../../testing/memory-store.js";
import { STELIS_MCP_PROTOCOL_VERSION } from "../tools.js";
import { validateMcpTools } from "../../../core/config/mcp-tools.js";

function serveMcp(deps: StelisServerDeps & { mcp?: StelisMcpConfig }) {
  return createStelisServer(deps, [mcpMount({ ...deps, router: deps.workflowRouter })]);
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
    fold: createLogFold(log),
  });
  const server = serveMcp({
    log,
    events,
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
      new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`)),
    );
    const { tools } = await client.listTools();
    expect(tools.find((tool) => tool.name === "Count")?.annotations).toMatchObject({
      readOnlyHint: true,
      idempotentHint: true,
    });

    const counted = await client.callTool({ name: "Count", arguments: { of: "tiles" } });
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
const Work = command("Work", z.object({ label: z.string() }));
const work = defineWorkflow({
  name: "work",
  trigger: Work,
  async handler() {},
});

test("discovers and invokes project commands and workflows without a bot or routing arguments", async () => {
  const store = new MemoryStore();
  const events = buildEventRegistry({ ...stelisEvents, Saved });
  const commands = buildCommandRegistry({ Save, Work });
  const log = new EventLog({ store, registry: events, commands });
  const handler = defineHandler({
    trigger: Save,
    async handler({ payload }, { emit }) {
      if (payload.label === "reject!") throw new Error("Rejected label");
      await emit(Saved.create(payload));
      return { label: payload.label };
    },
  });
  const router = new WorkflowRouter({
    log,
    handlers: [handler],
    workflows: [work],
    executor: {
      run: async () => {
        throw new Error("No steps in this test");
      },
    },
  });
  await router.start();
  const server = serveMcp({
    log,
    events,
    commands,
    workflowRouter: router,
    mcp: { tools: [Save, work] },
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
      new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`)),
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
    expect(save.inputSchema.properties).not.toHaveProperty("chatId");
    expect(save.inputSchema.properties).not.toHaveProperty("input");

    const saved = await client.callTool({ name: "Save", arguments: { label: "hello" } });
    expect(saved.isError).not.toBe(true);
    expect(saved.structuredContent).toMatchObject({
      status: "done",
      result: { label: "hello!" },
      caused: [expect.objectContaining({ type: "Saved", payload: { label: "hello!" } })],
    });
    const row = store.committed.find((row) => row.type === "Save")!;
    expect(row.metadata).toMatchObject({ origin: "mcp" });
    expect(row.payload).toEqual({ label: "hello!" });
    const beforeInvalid = store.committed.length;
    const invalid = await client.callTool({ name: "Save", arguments: { label: 7 } });
    expect(invalid.isError).toBe(true);
    expect(store.committed).toHaveLength(beforeInvalid);
    const rejected = await client.callTool({ name: "Save", arguments: { label: "reject" } });
    expect(rejected.structuredContent).toMatchObject({
      status: "rejected",
      reason: "Rejected label",
    });

    const started = await client.callTool({
      name: "work",
      arguments: { label: "workflow result" },
    });
    expect(started.isError).not.toBe(true);
    const { workflowId } = started.structuredContent as { workflowId: string };
    expect(workflowId).toEqual(expect.any(String));
    expect(router.has(workflowId)).toBe(true);
  } finally {
    await client.close();
    await server.close();
    await router.stop();
  }
});

test("rejects duplicate, reserved, invalid and non-object project tool contracts", () => {
  expect(() => validateMcpTools([Save, Save])).toThrow(/declared twice/);
  expect(() => validateMcpTools([command("stelis_say", z.object({}))])).toThrow(
    /cannot start with/,
  );
  expect(() => validateMcpTools([command("not a tool name", z.object({}))])).toThrow(
    /MCP tool name/,
  );
  expect(() => validateMcpTools([command("Scalar", z.string())])).toThrow(/object input/);
});

test("workflow tools accept a single command array and reject ambiguous triggers", () => {
  expect(() =>
    validateMcpTools([defineWorkflow({ name: "single", trigger: [Work], async handler() {} })]),
  ).not.toThrow();
  for (const trigger of [
    [Work, Save],
    [Work, Saved],
  ]) {
    expect(() =>
      validateMcpTools([defineWorkflow({ name: "multiple", trigger, async handler() {} })]),
    ).toThrow(/command triggers/);
  }
});
