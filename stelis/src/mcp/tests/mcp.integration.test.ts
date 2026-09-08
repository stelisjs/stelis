import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { afterAll, afterEach, beforeEach, describe, expect, test } from "vitest";
import { Pool } from "pg";
import { z } from "zod";
import { EventLog } from "../../event-store/event-log.js";
import { EventStore } from "../../event-store/event-store.js";
import { buildEventRegistry, event } from "../../event-store/event.js";
import { createStelisServer, type StelisServer } from "../../server/server.js";
import { stelisEvents } from "../../stelisEvents.js";
import { bindTasks, buildTaskRegistry, installRuntime, uninstallRuntime } from "../../tasks/runtime.js";
import { TaskBoard } from "../../tasks/task-board.js";
import { TaskService } from "../../tasks/task-service.js";
import { task } from "../../tasks/task.js";
import { STELIS_MCP_PROTOCOL_VERSION, STELIS_MCP_TOOL_NAMES } from "../tools.js";

const connectionString =
  process.env.DATABASE_URL ?? "postgres://stelis:stelis@localhost:5432/stelis";
const pool = new Pool({ connectionString });

const Finished = event(
  "McpFixtureFinished",
  z.object({ owner: z.string().describe("Repository owner"), sha: z.string() }),
);
const Failed = event(
  "McpFixtureFailed",
  z.object({ owner: z.string(), reason: z.string() }),
);
const work = task({
  input: z.object({ owner: z.string() }),
  onSuccess: Finished,
  onFail: Failed,
  prompt: ({ input }) => `Finish the repository work for ${input.owner}.`,
});
const eventRegistry = buildEventRegistry({ ...stelisEvents, Finished, Failed });
const taskRegistry = buildTaskRegistry({ work });
const tasks = bindTasks({ work }, { origin: "mcp-test" });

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
  service = new TaskService({ log, taskBoard: board, taskRegistry });
  installRuntime({ log, registry: taskRegistry });
  server = createStelisServer({ log, events: eventRegistry, taskService: service });
  baseUrl = `http://127.0.0.1:${await server.listen(0)}`;
});

afterEach(async () => {
  await closeClients();
  uninstallRuntime();
  board.stop();
  await server.close();
  await pool.query(`drop schema if exists "${schema}" cascade`);
});

async function closeClients(): Promise<void> {
  await Promise.allSettled(clients.splice(0).map((client) => client.close()));
}

async function restartServer(): Promise<void> {
  await closeClients();
  uninstallRuntime();
  board.stop();
  await server.close();

  const store = new EventStore(pool, { schema });
  log = new EventLog({ store, registry: eventRegistry });
  board = new TaskBoard({ log });
  await board.start();
  service = new TaskService({ log, taskBoard: board, taskRegistry });
  installRuntime({ log, registry: taskRegistry });
  server = createStelisServer({ log, events: eventRegistry, taskService: service });
  baseUrl = `http://127.0.0.1:${await server.listen(0)}`;
}

afterAll(async () => {
  await pool.end();
});

async function connectClient(
  onRequest?: (request: Request) => void,
): Promise<Client> {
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

async function dispatch(owner = "acme"): Promise<string> {
  const { taskId } = await tasks.work({ owner });
  await until(() => board.get(taskId) !== undefined, `task ${taskId} to fold`);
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
    expect((await client.listTools()).tools.map(({ name }) => name)).toEqual(
      STELIS_MCP_TOOL_NAMES,
    );
    expect(requests.map((request) => request.headers.get("mcp-session-id"))).toEqual([
      null,
      null,
    ]);
    expect(requests[1]!.headers.get("mcp-protocol-version")).toBe(
      STELIS_MCP_PROTOCOL_VERSION,
    );
    expect(requests[1]!.headers.get("mcp-method")).toBe("tools/list");
  });

  test("inspects and succeeds a Run with structured and text results", async () => {
    const taskId = await dispatch();
    const client = await connectClient();

    const inspected = await client.callTool({
      name: "stelis_get_task",
      arguments: { taskId },
    });
    expect(structured(inspected)).toMatchObject({
      taskId,
      status: "pending",
      input: { owner: "acme" },
      prompt: "Finish the repository work for acme.",
      completion: {
        success: {
          event: "McpFixtureFinished",
          validationMode: "merged_input",
          existingInput: { owner: "acme" },
          schema: {
            properties: { owner: { description: "Repository owner" } },
            required: ["owner", "sha"],
          },
        },
      },
    });
    expect(inspected.content[0]).toMatchObject({ type: "text" });

    const completed = await client.callTool({
      name: "stelis_success",
      arguments: { taskId, data: { sha: "abc123" } },
    });
    expect(completed.isError).not.toBe(true);
    expect(structured(completed)).toEqual({ taskId, status: "succeeded", orphaned: false });
  });

  test("keeps interleaved Runs independent on one connection", async () => {
    const firstId = await dispatch("first");
    const secondId = await dispatch("second");
    const client = await connectClient();

    const [first, second] = await Promise.all([
      client.callTool({ name: "stelis_get_task", arguments: { taskId: firstId } }),
      client.callTool({ name: "stelis_get_task", arguments: { taskId: secondId } }),
    ]);
    expect(structured(first)).toMatchObject({ taskId: firstId, input: { owner: "first" } });
    expect(structured(second)).toMatchObject({ taskId: secondId, input: { owner: "second" } });

    await client.callTool({
      name: "stelis_success",
      arguments: { taskId: firstId, data: { sha: "abc123" } },
    });
    expect(
      structured(
        await client.callTool({ name: "stelis_get_task", arguments: { taskId: secondId } }),
      ),
    ).toMatchObject({ taskId: secondId, status: "pending" });
  });

  test("creates an Ask, returns pending, and resumes the answer on a fresh client", async () => {
    const taskId = await dispatch();
    const firstClient = await connectClient();
    const asked = await firstClient.callTool({
      name: "stelis_ask",
      arguments: { taskId, questions: { base: "Which base branch?" } },
    });
    const { askId } = structured<{ askId: string }>(asked);

    expect(
      structured(
        await firstClient.callTool({
          name: "stelis_wait",
          arguments: { taskId: askId, timeoutMs: 0 },
        }),
      ),
    ).toEqual({ taskId: askId, status: "pending" });

    await until(() => board.get(askId) !== undefined, `Ask ${askId} to fold`);
    await service.succeed(askId, { answers: { base: "main" } });
    const resumed = await connectClient();
    expect(
      structured(
        await resumed.callTool({ name: "stelis_wait", arguments: { taskId: askId } }),
      ),
    ).toEqual({
      taskId: askId,
      status: "succeeded",
      data: { answers: { base: "main" } },
    });

    expect(
      structured(
        await resumed.callTool({ name: "stelis_get_task", arguments: { taskId } }),
      ),
    ).toMatchObject({ asks: { items: [{ askId, status: "succeeded" }], total: 1 } });

    expect(
      structured(
        await resumed.callTool({
          name: "stelis_success",
          arguments: { taskId, data: { sha: "abc123" } },
        }),
      ),
    ).toEqual({ taskId, status: "succeeded", orphaned: false });
  });

  test("reads persisted Ask and Outcome state after Stelis restarts", async () => {
    const taskId = await dispatch();
    const client = await connectClient();
    const asked = await client.callTool({
      name: "stelis_ask",
      arguments: { taskId, questions: { base: "Which base branch?" } },
    });
    const { askId } = structured<{ askId: string }>(asked);
    await until(() => board.get(askId) !== undefined, `Ask ${askId} to fold`);
    await service.succeed(askId, { answers: { base: "main" } });
    await service.succeed(taskId, { sha: "abc123" });
    await restartServer();

    const resumed = await connectClient();
    expect(
      structured(await resumed.callTool({ name: "stelis_wait", arguments: { taskId: askId } })),
    ).toEqual({
      taskId: askId,
      status: "succeeded",
      data: { answers: { base: "main" } },
    });
    expect(
      structured(await resumed.callTool({ name: "stelis_get_task", arguments: { taskId } })),
    ).toMatchObject({
      status: "succeeded",
      data: { sha: "abc123" },
      asks: { items: [{ askId, status: "succeeded" }], total: 1 },
    });
  });

  test("recovers a committed Ask through parent inspection without creating another", async () => {
    const taskId = await dispatch();
    const client = await connectClient();
    const asked = await client.callTool({
      name: "stelis_ask",
      arguments: { taskId, questions: { base: "Which base branch?" } },
    });
    const { askId } = structured<{ askId: string }>(asked);
    await until(() => board.get(askId) !== undefined, `Ask ${askId} to fold`);

    const recovered = structured<{ asks: { items: { askId: string }[]; total: number } }>(
      await client.callTool({ name: "stelis_get_task", arguments: { taskId } }),
    );
    expect(recovered.asks).toMatchObject({ items: [{ askId }], total: 1 });
  });

  test("returns invalid completion as a tool error and leaves the Run correctable", async () => {
    const taskId = await dispatch();
    const client = await connectClient();

    const rejected = await client.callTool({
      name: "stelis_success",
      arguments: { taskId, data: {} },
    });
    expect(rejected.isError).toBe(true);
    expect((rejected.content[0] as { text: string }).text).toContain(
      '"code": "invalid_completion_data"',
    );
    expect(board.get(taskId)?.status).toBe("pending");

    const corrected = await client.callTool({
      name: "stelis_success",
      arguments: { taskId, data: { sha: "abc123" } },
    });
    expect(corrected.isError).not.toBe(true);
  });

  test("recording failure is a successful tool call and waiting returns its data", async () => {
    const taskId = await dispatch();
    const client = await connectClient();

    const failed = await client.callTool({
      name: "stelis_fail",
      arguments: { taskId, data: { reason: "conflict" } },
    });
    expect(failed.isError).not.toBe(true);
    expect(structured(failed)).toEqual({ taskId, status: "failed", orphaned: false });
    expect(
      structured(await client.callTool({ name: "stelis_wait", arguments: { taskId } })),
    ).toEqual({ taskId, status: "failed", data: { reason: "conflict" } });
  });

  test("reports an Outcome addressed to a dead Workflow as orphaned", async () => {
    const workflowTasks = bindTasks(
      { work },
      { origin: "mcp-test", workflowId: "dead-workflow" },
    );
    const { taskId } = await workflowTasks.work({ owner: "acme" });
    await until(() => board.get(taskId) !== undefined, `task ${taskId} to fold`);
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
    const taskId = await dispatch();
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
    await until(() => ["succeeded", "failed"].includes(board.get(taskId)?.status ?? ""), "terminal fold");
    const lifecycle = [];
    for await (const event of log.read({ types: ["stelis.TaskSucceeded", "stelis.TaskFailed"] })) {
      lifecycle.push(event);
    }
    expect(lifecycle).toHaveLength(1);
  });

  test("disconnecting a wait releases its waiter without changing the Run", async () => {
    const taskId = await dispatch();
    const client = await connectClient();
    const controller = new AbortController();
    const waiting = client.callTool(
      { name: "stelis_wait", arguments: { taskId, timeoutMs: 25_000 } },
      { signal: controller.signal },
    );
    await until(() => service.waiterCount === 1, "MCP waiter registration");

    controller.abort();
    await expect(waiting).rejects.toThrow();
    await until(() => service.waiterCount === 0, "MCP waiter cleanup");
    expect(board.get(taskId)?.status).toBe("pending");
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
      headers: modernHeaders("tools/call", "stelis_wait"),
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
    await expect(
      client.callTool({ name: "stelis_nope", arguments: {} }),
    ).rejects.toMatchObject({ code: -32602, message: expect.stringMatching(/not found/i) });
  });

  test("rejects invalid tool arguments before invoking the operation", async () => {
    const client = await connectClient();
    const invalid = await client.callTool({
      name: "stelis_ask",
      arguments: { taskId: "missing", questions: {} },
    });

    expect(invalid.isError).toBe(true);
    expect((invalid.content[0] as { text: string }).text).toMatch(/At least one question|required/i);
  });
});

function modernRequest(method: string, params: Record<string, unknown>, version = STELIS_MCP_PROTOCOL_VERSION) {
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
