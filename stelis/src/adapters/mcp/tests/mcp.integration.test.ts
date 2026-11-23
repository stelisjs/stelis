import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { afterEach, beforeEach, describe, expect, test } from "vite-plus/test";
import { EventLog } from "../../../core/eventsourcing/services/event-log.js";
import { buildEventRegistry } from "../../../core/eventsourcing/definitions/event.js";
import {
  createStelisServer,
  type StelisServerDeps,
  type StelisServer,
} from "../../http/express/app.js";
import type { StelisMcpConfig } from "../../../core/config/services/mcp-tools.js";
import { mcpMount } from "../../../platforms/node/start.js";
import {
  RunStarted,
  stelisEvents,
} from "../../../core/system/events/stelis-events.js";
import { STEP_RUN_TYPE } from "../../../core/system/definitions/stelis-runs.js";
import { RunBoard } from "../../../core/runs/services/run-board.js";
import { RunService } from "../../../core/runs/services/run-service.js";
import {
  STELIS_MCP_PROTOCOL_VERSION,
  STELIS_MCP_TOOL_NAMES,
} from "../tools.js";
import { testLog, type TestLog } from "../../../../test/helpers/cli.js";

function serveMcp(deps: StelisServerDeps & { mcp?: StelisMcpConfig }) {
  return createStelisServer(deps, [
    mcpMount({ ...deps, router: deps.reactions }),
  ]);
}

const eventRegistry = buildEventRegistry(stelisEvents);
const ENDED_COMMAND = "cmd-ended";
const isCommandRunning = (commandId: string) => commandId !== ENDED_COMMAND;

let sqlite: TestLog;
let log: EventLog;
let board: RunBoard;
let service: RunService;
let server: StelisServer;
let baseUrl: string;
let counter = 0;
const clients: Client[] = [];

beforeEach(async () => {
  sqlite = testLog();
  const store = sqlite.events();
  log = new EventLog({ store, registry: eventRegistry });
  board = new RunBoard({ log });
  await board.start();
  service = new RunService({ log, runBoard: board, isCommandRunning });
  server = serveMcp({ log, runService: service });
  baseUrl = `http://127.0.0.1:${await server.listen(0)}`;
});

afterEach(async () => {
  await closeClients();
  board.stop();
  await server.close();
  sqlite.remove();
});

async function closeClients(): Promise<void> {
  await Promise.allSettled(clients.splice(0).map((client) => client.close()));
}

async function restartServer(): Promise<void> {
  await closeClients();
  board.stop();
  await server.close();

  const store = sqlite.events();
  log = new EventLog({ store, registry: eventRegistry });
  board = new RunBoard({ log });
  await board.start();
  service = new RunService({ log, runBoard: board, isCommandRunning });
  server = serveMcp({ log, runService: service });
  baseUrl = `http://127.0.0.1:${await server.listen(0)}`;
}

async function connectClient(
  onRequest?: (request: Request) => void,
): Promise<Client> {
  const transport = new StreamableHTTPClientTransport(
    new URL(`${baseUrl}/mcp`),
    {
      fetch: async (input, init) => {
        const request = new Request(input, init);
        onRequest?.(request.clone());
        return fetch(request);
      },
    },
  );
  const client = new Client(
    { name: "stelis-integration-fixture", version: "1.0.0" },
    { versionNegotiation: { mode: { pin: STELIS_MCP_PROTOCOL_VERSION } } },
  );
  await client.connect(transport);
  clients.push(client);
  return client;
}

async function startStep(
  owner = "acme",
  commandId = "cmd-running",
): Promise<string> {
  const runId = `step-${owner}-${counter++}`;
  await log.append(
    RunStarted.create({
      runId,
      runType: STEP_RUN_TYPE,
      tags: { commandId, handler: "Work", command: `work ${owner}` },
    }),
    { origin: "handler:Work", runId },
  );
  await until(() => board.get(runId) !== undefined, `run ${runId} to fold`);
  return runId;
}

async function until(
  predicate: () => boolean,
  description: string,
): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt++) {
    if (predicate()) {
      return;
    }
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
    expect(
      requests.map((request) => request.headers.get("mcp-session-id")),
    ).toEqual([null, null]);
    expect(requests[1]!.headers.get("mcp-protocol-version")).toBe(
      STELIS_MCP_PROTOCOL_VERSION,
    );
    expect(requests[1]!.headers.get("mcp-method")).toBe("tools/list");
  });

  test("inspects and succeeds a Run with structured and text results", async () => {
    const runId = await startStep();
    const client = await connectClient();

    const inspected = await client.callTool({
      name: "stelis_get_run",
      arguments: { runId },
    });
    expect(structured(inspected)).toMatchObject({
      runId,
      status: "running",
      tags: { commandId: "cmd-running", handler: "Work", command: "work acme" },
      completion: {
        success: { outcome: "success", schema: { type: "object" } },
        failure: {
          outcome: "failure",
          schema: {
            properties: {
              exitCode: { type: "number" },
              reason: { type: "string" },
            },
          },
        },
      },
    });
    const { completion } = structured(inspected) as {
      completion: Record<string, Record<string, unknown>>;
    };
    expect(completion["success"]).not.toHaveProperty("event");
    expect(completion["failure"]).not.toHaveProperty("event");
    expect(inspected.structuredContent).not.toHaveProperty("prompt");
    expect(inspected.content[0]).toMatchObject({ type: "text" });

    const completed = await client.callTool({
      name: "stelis_success",
      arguments: { runId, data: { sha: "abc123" } },
    });
    expect(completed.isError).not.toBe(true);
    expect(structured(completed)).toEqual({
      runId,
      status: "succeeded",
    });
  });

  test("keeps interleaved Runs independent on one connection", async () => {
    const firstId = await startStep("first");
    const secondId = await startStep("second");
    const client = await connectClient();

    const [first, second] = await Promise.all([
      client.callTool({
        name: "stelis_get_run",
        arguments: { runId: firstId },
      }),
      client.callTool({
        name: "stelis_get_run",
        arguments: { runId: secondId },
      }),
    ]);
    expect(structured(first)).toMatchObject({
      runId: firstId,
      tags: { command: "work first" },
    });
    expect(structured(second)).toMatchObject({
      runId: secondId,
      tags: { command: "work second" },
    });

    await client.callTool({
      name: "stelis_success",
      arguments: { runId: firstId, data: { sha: "abc123" } },
    });
    expect(
      structured(
        await client.callTool({
          name: "stelis_get_run",
          arguments: { runId: secondId },
        }),
      ),
    ).toMatchObject({ runId: secondId, status: "running" });
  });

  test("reads persisted Run and Outcome state after Stelis restarts", async () => {
    const runId = await startStep();
    await service.succeed(runId, { sha: "abc123" });
    await restartServer();

    const resumed = await connectClient();
    expect(
      structured(
        await resumed.callTool({
          name: "stelis_get_run",
          arguments: { runId },
        }),
      ),
    ).toMatchObject({
      status: "succeeded",
      data: { sha: "abc123" },
    });
  });

  test("returns invalid completion as a tool error and leaves the Run correctable", async () => {
    const runId = await startStep();
    const client = await connectClient();

    const rejected = await client.callTool({
      name: "stelis_fail",
      arguments: { runId, data: { exitCode: "two" } },
    });
    expect(rejected.isError).toBe(true);
    expect((rejected.content[0] as { text: string }).text).toContain(
      '"code": "invalid_completion_data"',
    );
    expect(board.get(runId)?.status).toBe("running");

    const corrected = await client.callTool({
      name: "stelis_fail",
      arguments: { runId, data: { exitCode: 2 } },
    });
    expect(corrected.isError).not.toBe(true);
  });

  test("recording failure is a successful tool call and inspection returns its data", async () => {
    const runId = await startStep();
    const client = await connectClient();

    const failed = await client.callTool({
      name: "stelis_fail",
      arguments: { runId, data: { reason: "conflict" } },
    });
    expect(failed.isError).not.toBe(true);
    expect(structured(failed)).toEqual({
      runId,
      status: "failed",
    });
    await until(() => board.get(runId)?.status === "failed", "failure to fold");
    expect(
      structured(
        await client.callTool({ name: "stelis_get_run", arguments: { runId } }),
      ),
    ).toMatchObject({ runId, status: "failed", data: { reason: "conflict" } });
  });

  test("refuses an Outcome for a step whose command has ended as a tool error", async () => {
    const runId = await startStep("acme", ENDED_COMMAND);
    const client = await connectClient();

    const refused = await client.callTool({
      name: "stelis_success",
      arguments: { runId, data: { sha: "abc123" } },
    });
    expect(refused.isError).toBe(true);
    expect((refused.content[0] as { text: string }).text).toContain(
      '"code": "command_not_running"',
    );
    expect(board.get(runId)?.status).toBe("running");
  });

  test("REST and MCP completions share one concurrency guard", async () => {
    const runId = await startStep();
    const client = await connectClient();

    const [mcp, rest] = await Promise.all([
      client.callTool({
        name: "stelis_success",
        arguments: { runId, data: { sha: "abc123" } },
      }),
      fetch(`${baseUrl}/api/runs/${runId}/fail`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ data: { reason: "conflict" } }),
      }),
    ]);

    expect(
      [mcp.isError === true, rest.status === 409].filter(Boolean),
    ).toHaveLength(1);
    await until(
      () => ["succeeded", "failed"].includes(board.get(runId)?.status ?? ""),
      "terminal fold",
    );
    const lifecycle = [];
    for await (const event of log.read({
      types: ["stelis.RunSucceeded", "stelis.RunFailed"],
    })) {
      lifecycle.push(event);
    }
    expect(lifecycle).toHaveLength(1);
  });
});

describe("the MCP protocol boundary", () => {
  test("rejects a supplied foreign Origin before protocol execution", async () => {
    const response = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: {
        origin: "https://attacker.example",
        "content-type": "application/json",
      },
      body: "{}",
    });

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({
      error: { code: "foreign_origin" },
    });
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
      headers: modernHeaders("tools/call", "stelis_get_run"),
      body: JSON.stringify(body),
    });
    expect(mismatch.status).toBe(400);
    expect(await mismatch.json()).toMatchObject({ error: { code: -32020 } });

    const toolCall = modernRequest("tools/call", {
      name: "stelis_get_run",
      arguments: { runId: "missing" },
    });
    const nameMismatch = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: modernHeaders("tools/call", "stelis_success"),
      body: JSON.stringify(toolCall),
    });
    expect(nameMismatch.status).toBe(400);
    expect(await nameMismatch.json()).toMatchObject({
      error: { code: -32020 },
    });
  });

  test("rejects unsupported protocol versions and unknown methods", async () => {
    const unsupported = modernRequest("tools/list", {}, "2099-01-01");
    const unsupportedResponse = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: modernHeaders("tools/list", undefined, "2099-01-01"),
      body: JSON.stringify(unsupported),
    });
    expect(unsupportedResponse.status).toBe(400);
    expect(await unsupportedResponse.json()).toMatchObject({
      error: { code: -32022 },
    });

    const unknownResponse = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: modernHeaders("stelis/nope"),
      body: JSON.stringify(modernRequest("stelis/nope", {})),
    });
    expect(unknownResponse.status).toBe(404);
    expect(await unknownResponse.json()).toMatchObject({
      error: { code: -32601 },
    });

    const client = await connectClient();
    await expect(
      client.callTool({ name: "stelis_nope", arguments: {} }),
    ).rejects.toMatchObject({
      code: -32602,
      message: expect.stringMatching(/not found/i),
    });
  });

  test("rejects invalid tool arguments before invoking the operation", async () => {
    const client = await connectClient();
    const invalid = await client.callTool({
      name: "stelis_success",
      arguments: { runId: "missing", data: [] },
    });

    expect(invalid.isError).toBe(true);
    expect((invalid.content[0] as { text: string }).text).toMatch(
      /expected record|invalid input/i,
    );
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
        "io.modelcontextprotocol/clientInfo": {
          name: "raw-fixture",
          version: "1.0.0",
        },
        "io.modelcontextprotocol/clientCapabilities": {},
      },
    },
  };
}

function modernHeaders(
  method: string,
  name?: string,
  version = STELIS_MCP_PROTOCOL_VERSION,
) {
  return {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
    "mcp-protocol-version": version,
    "mcp-method": method,
    ...(name === undefined ? {} : { "mcp-name": name }),
  };
}
