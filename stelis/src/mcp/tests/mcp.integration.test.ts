import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { afterAll, afterEach, beforeEach, describe, expect, test } from "vitest";
import { Pool } from "pg";
import { z } from "zod";
import { EventLog } from "../../event-store/event-log.js";
import { EventStore } from "../../event-store/event-store.js";
import { buildEventRegistry } from "../../event-store/event.js";
import { createStelisServer, type StelisServer } from "../../server/server.js";
import { RunStarted, stelisEvents } from "../../stelisEvents.js";
import { WORKFLOW_STEP_TASK_TYPE } from "../../stelisTasks.js";
import { TaskBoard } from "../../tasks/task-board.js";
import { TaskService } from "../../tasks/task-service.js";
import { STELIS_MCP_PROTOCOL_VERSION, STELIS_MCP_TOOL_NAMES } from "../tools.js";

const connectionString =
  process.env.DATABASE_URL ?? "postgres://stelis:stelis@localhost:5432/stelis";
const pool = new Pool({ connectionString });

// The `result` schema each step reports against, as `execute` would register it.
const result = z.object({ sha: z.string().describe("Commit the work landed as") });
const eventRegistry = buildEventRegistry(stelisEvents);

let schema: string;
let log: EventLog;
let board: TaskBoard;
let service: TaskService;
let server: StelisServer;
let baseUrl: string;
let counter = 0;
const clients: Client[] = [];

beforeEach(async () => {
  schema = `test_mcp_${process.pid}_${counter++}`;
  await pool.query(`drop schema if exists "${schema}" cascade`);
  const store = new EventStore(pool, { schema });
  await store.ensureSchema();
  log = new EventLog({ store, registry: eventRegistry });
  board = new TaskBoard({ log });
  await board.start();
  service = new TaskService({ log, taskBoard: board, successSchemaOf: () => result });
  server = createStelisServer({ log, events: eventRegistry, taskService: service });
  baseUrl = `http://127.0.0.1:${await server.listen(0)}`;
});

afterEach(async () => {
  await closeClients();
  board.stop();
  await server.close();
  await pool.query(`drop schema if exists "${schema}" cascade`);
});

async function closeClients(): Promise<void> {
  await Promise.allSettled(clients.splice(0).map((client) => client.close()));
}

async function restartServer(): Promise<void> {
  await closeClients();
  board.stop();
  await server.close();

  const store = new EventStore(pool, { schema });
  log = new EventLog({ store, registry: eventRegistry });
  board = new TaskBoard({ log });
  await board.start();
  service = new TaskService({ log, taskBoard: board, successSchemaOf: () => result });
  server = createStelisServer({ log, events: eventRegistry, taskService: service });
  baseUrl = `http://127.0.0.1:${await server.listen(0)}`;
}

afterAll(async () => {
  await pool.end();
});

async function connectClient(onRequest?: (request: Request) => void): Promise<Client> {
  const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
    fetch: async (input, init) => {
      const request = new Request(input, init);
      onRequest?.(request.clone());
      return fetch(request);
    },
  });
  const client = new Client(
    { name: "stelis-integration-fixture", version: "1.0.0" },
    { versionNegotiation: { mode: { pin: STELIS_MCP_PROTOCOL_VERSION } } },
  );
  await client.connect(transport);
  clients.push(client);
  return client;
}

async function startStep(owner = "acme", workflowId?: string): Promise<string> {
  const taskId = `step-${owner}-${counter++}`;
  await log.append(
    RunStarted.create({
      taskId,
      taskType: WORKFLOW_STEP_TASK_TYPE,
      input: { workflow: "repo", command: `work ${owner}` },
    }),
    { origin: "workflow:repo", taskId, workflowId },
  );
  await until(() => board.get(taskId) !== undefined, `run ${taskId} to fold`);
  return taskId;
}

async function until(predicate: () => boolean, description: string): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt++) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`Timed out waiting for ${description}.`);
}

function structured<T>(value: { structuredContent?: unknown }): T {
  return value.structuredContent as T;
}

describe("the MCP client contract", () => {
  test("a released client discovers the stable tools through modern negotiation", async () => {
    const requests: Request[] = [];
    const client = await connectClient((request) => requests.push(request));

    expect(client.getProtocolEra()).toBe("modern");
    expect((await client.listTools()).tools.map(({ name }) => name)).toEqual(STELIS_MCP_TOOL_NAMES);
    expect(requests.map((request) => request.headers.get("mcp-session-id"))).toEqual([null, null]);
    expect(requests[1]!.headers.get("mcp-protocol-version")).toBe(STELIS_MCP_PROTOCOL_VERSION);
    expect(requests[1]!.headers.get("mcp-method")).toBe("tools/list");
  });

  test("inspects and succeeds a Run with structured and text results", async () => {
    const taskId = await startStep();
    const client = await connectClient();

    const inspected = await client.callTool({
      name: "stelis_get_task",
      arguments: { taskId },
    });
    expect(structured(inspected)).toMatchObject({
      taskId,
      status: "running",
      input: { workflow: "repo", command: "work acme" },
      completion: {
        success: {
          event: "stelis.WorkflowStepSucceeded",
          validationMode: "data_only",
          schema: {
            properties: { sha: { description: "Commit the work landed as" } },
            required: ["sha"],
          },
        },
        failure: { event: "stelis.WorkflowStepFailed", validationMode: "merged_input" },
      },
    });
    expect(inspected.structuredContent).not.toHaveProperty("prompt");
    expect(inspected.content[0]).toMatchObject({ type: "text" });

    const completed = await client.callTool({
      name: "stelis_success",
      arguments: { taskId, data: { sha: "abc123" } },
    });
    expect(completed.isError).not.toBe(true);
    expect(structured(completed)).toEqual({ taskId, status: "succeeded", orphaned: false });
  });

  test("keeps interleaved Runs independent on one connection", async () => {
    const firstId = await startStep("first");
    const secondId = await startStep("second");
    const client = await connectClient();

    const [first, second] = await Promise.all([
      client.callTool({ name: "stelis_get_task", arguments: { taskId: firstId } }),
      client.callTool({ name: "stelis_get_task", arguments: { taskId: secondId } }),
    ]);
    expect(structured(first)).toMatchObject({ taskId: firstId, input: { command: "work first" } });
    expect(structured(second)).toMatchObject({
      taskId: secondId,
      input: { command: "work second" },
    });

    await client.callTool({
      name: "stelis_success",
      arguments: { taskId: firstId, data: { sha: "abc123" } },
    });
    expect(
      structured(
        await client.callTool({ name: "stelis_get_task", arguments: { taskId: secondId } }),
      ),
    ).toMatchObject({ taskId: secondId, status: "running" });
  });

  test("reads persisted Run and Outcome state after Stelis restarts", async () => {
    const taskId = await startStep();
    await service.succeed(taskId, { sha: "abc123" });
    await restartServer();

    const resumed = await connectClient();
    expect(
      structured(await resumed.callTool({ name: "stelis_get_task", arguments: { taskId } })),
    ).toMatchObject({
      status: "succeeded",
      data: { sha: "abc123" },
    });
  });

  test("returns invalid completion as a tool error and leaves the Run correctable", async () => {
    const taskId = await startStep();
    const client = await connectClient();

    const rejected = await client.callTool({
      name: "stelis_success",
      arguments: { taskId, data: {} },
    });
    expect(rejected.isError).toBe(true);
    expect((rejected.content[0] as { text: string }).text).toContain(
      '"code": "invalid_completion_data"',
    );
    expect(board.get(taskId)?.status).toBe("running");

    const corrected = await client.callTool({
      name: "stelis_success",
      arguments: { taskId, data: { sha: "abc123" } },
    });
    expect(corrected.isError).not.toBe(true);
  });

  test("recording failure is a successful tool call and inspection returns its data", async () => {
    const taskId = await startStep();
    const client = await connectClient();

    const failed = await client.callTool({
      name: "stelis_fail",
      arguments: { taskId, data: { reason: "conflict" } },
    });
    expect(failed.isError).not.toBe(true);
    expect(structured(failed)).toEqual({ taskId, status: "failed", orphaned: false });
    await until(() => board.get(taskId)?.status === "failed", "failure to fold");
    expect(
      structured(await client.callTool({ name: "stelis_get_task", arguments: { taskId } })),
    ).toMatchObject({ taskId, status: "failed", data: { reason: "conflict" } });
  });

  test("reports an Outcome addressed to a dead Workflow as orphaned", async () => {
    const taskId = await startStep("acme", "dead-workflow");
    const client = await connectClient();

    expect(
      structured(
        await client.callTool({
          name: "stelis_success",
          arguments: { taskId, data: { sha: "abc123" } },
        }),
      ),
    ).toEqual({ taskId, status: "succeeded", orphaned: true });
  });

  test("REST and MCP completions share one concurrency guard", async () => {
    const taskId = await startStep();
    const client = await connectClient();

    const [mcp, rest] = await Promise.all([
      client.callTool({
        name: "stelis_success",
        arguments: { taskId, data: { sha: "abc123" } },
      }),
      fetch(`${baseUrl}/api/tasks/${taskId}/fail`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ data: { reason: "conflict" } }),
      }),
    ]);

    expect([mcp.isError === true, rest.status === 409].filter(Boolean)).toHaveLength(1);
    await until(
      () => ["succeeded", "failed"].includes(board.get(taskId)?.status ?? ""),
      "terminal fold",
    );
    const lifecycle = [];
    for await (const event of log.read({ types: ["stelis.RunSucceeded", "stelis.RunFailed"] })) {
      lifecycle.push(event);
    }
    expect(lifecycle).toHaveLength(1);
  });
});

describe("the MCP protocol boundary", () => {
  test("rejects a supplied foreign Origin before protocol execution", async () => {
    const response = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: { origin: "https://attacker.example", "content-type": "application/json" },
      body: "{}",
    });

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: { code: "foreign_origin" } });
  });

  test("rejects malformed JSON with a JSON-RPC parse error", async () => {
    const response = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{",
    });

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      jsonrpc: "2.0",
      id: null,
      error: { code: -32700 },
    });
  });

  test("rejects missing and mismatched modern headers", async () => {
    const body = modernRequest("tools/list", {});
    const missing = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    expect(missing.status).toBe(400);
    expect(await missing.json()).toMatchObject({ error: { code: -32020 } });

    const mismatch = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: modernHeaders("tools/call", "stelis_get_task"),
      body: JSON.stringify(body),
    });
    expect(mismatch.status).toBe(400);
    expect(await mismatch.json()).toMatchObject({ error: { code: -32020 } });

    const toolCall = modernRequest("tools/call", {
      name: "stelis_get_task",
      arguments: { taskId: "missing" },
    });
    const nameMismatch = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: modernHeaders("tools/call", "stelis_success"),
      body: JSON.stringify(toolCall),
    });
    expect(nameMismatch.status).toBe(400);
    expect(await nameMismatch.json()).toMatchObject({ error: { code: -32020 } });
  });

  test("rejects unsupported protocol versions and unknown methods", async () => {
    const unsupported = modernRequest("tools/list", {}, "2099-01-01");
    const unsupportedResponse = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: modernHeaders("tools/list", undefined, "2099-01-01"),
      body: JSON.stringify(unsupported),
    });
    expect(unsupportedResponse.status).toBe(400);
    expect(await unsupportedResponse.json()).toMatchObject({ error: { code: -32022 } });

    const unknownResponse = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: modernHeaders("stelis/nope"),
      body: JSON.stringify(modernRequest("stelis/nope", {})),
    });
    expect(unknownResponse.status).toBe(404);
    expect(await unknownResponse.json()).toMatchObject({ error: { code: -32601 } });

    const client = await connectClient();
    await expect(client.callTool({ name: "stelis_nope", arguments: {} })).rejects.toMatchObject({
      code: -32602,
      message: expect.stringMatching(/not found/i),
    });
  });

  test("rejects invalid tool arguments before invoking the operation", async () => {
    const client = await connectClient();
    const invalid = await client.callTool({
      name: "stelis_success",
      arguments: { taskId: "missing", data: [] },
    });

    expect(invalid.isError).toBe(true);
    expect((invalid.content[0] as { text: string }).text).toMatch(/expected record|invalid input/i);
  });
});

function modernRequest(
  method: string,
  params: Record<string, unknown>,
  version = STELIS_MCP_PROTOCOL_VERSION,
) {
  return {
    jsonrpc: "2.0",
    id: 1,
    method,
    params: {
      ...params,
      _meta: {
        "io.modelcontextprotocol/protocolVersion": version,
        "io.modelcontextprotocol/clientInfo": { name: "raw-fixture", version: "1.0.0" },
        "io.modelcontextprotocol/clientCapabilities": {},
      },
    },
  };
}

function modernHeaders(method: string, name?: string, version = STELIS_MCP_PROTOCOL_VERSION) {
  return {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
    "mcp-protocol-version": version,
    "mcp-method": method,
    ...(name === undefined ? {} : { "mcp-name": name }),
  };
}
