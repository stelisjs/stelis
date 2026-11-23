import { once } from "node:events";
import { request, type IncomingMessage } from "node:http";
import { afterEach, describe, expect, test } from "vite-plus/test";
import { z } from "zod";
import type {
  HandlerList,
  StelisConfig,
} from "../../../../core/config/services/config.js";
import {
  buildQueryRegistry,
  command,
  query,
} from "../../../../core/eventsourcing/definitions/command.js";
import {
  event,
  type Envelope,
} from "../../../../core/eventsourcing/definitions/event.js";
import type { EventLog } from "../../../../core/eventsourcing/services/event-log.js";
import {
  projection,
  type GetState,
} from "../../../../core/eventsourcing/definitions/projection.js";
import { Queries } from "../../../../core/eventsourcing/services/queries.js";
import type { RunService } from "../../../../core/runs/services/run-service.js";
import { defineHandler } from "../../../../core/runs/definitions/reaction.js";
import { CommandHandled } from "../../../../core/system/events/stelis-events.js";
import {
  ReadUserRole,
  stelisQueries,
} from "../../../../core/system/commands/stelis-commands.js";
import { testApp, type ServedApp } from "../../../../testing/test-app.js";
import { createStelisServer } from "../app.js";
import { local } from "../../../../core/config/definitions/api.js";
import {
  closeLiveStreams,
  events,
  openLiveStream,
  refusedStatus,
} from "../../../../../test/helpers/live-stream.js";

const RecipeAdded = event("RecipeAdded", z.object({ title: z.string() }));
const RecipeCosted = event(
  "RecipeCosted",
  z.object({ title: z.string(), cost: z.number() }),
);
const AddRecipe = command("AddRecipe", z.object({ title: z.string() }));
const CostRecipe = command("CostRecipe", z.object({ title: z.string() }));
const ReadCookbook = query("ReadCookbook", z.object({}));
const ReadCosts = query("ReadCosts", z.object({}));

const recipes = projection([RecipeAdded, RecipeCosted], {
  initial: () => [] as string[],
  reduce: (seen, entry: Envelope) => [...seen, entry.type],
});

const handlers: HandlerList = [
  defineHandler({
    trigger: AddRecipe,
    handler: async ({ payload }, { emit }) => {
      await emit(RecipeAdded.create(payload));
      await emit(RecipeCosted.create({ ...payload, cost: 4 }));
    },
  }),
  defineHandler({
    trigger: CostRecipe,
    handler: async ({ payload }, { emit }) => {
      await emit(RecipeCosted.create({ ...payload, cost: 4 }));
    },
  }),
  defineHandler({
    trigger: ReadCookbook,
    handler: async () => ({ titles: [] }),
  }),
  defineHandler({ trigger: ReadCosts, handler: async () => ({ costs: [] }) }),
];

const config: StelisConfig = {
  api: local({ db: "postgres://unused" }),
  events: { RecipeAdded, RecipeCosted },
  commands: { AddRecipe, CostRecipe, ReadCookbook, ReadCosts },
  handlers,
  ui: [{ port: 0, entrypoint: "./ui", snapshots: { recipes } }],
};

const asked: { url: string; headers: Record<string, string> }[] = [];

const readUserRole = defineHandler({
  trigger: ReadUserRole,
  handler: async ({ payload }) => {
    asked.push(payload);
    const role = payload.headers["x-role"];
    if (role === "broken") {
      throw new Error("The token store is down.");
    }
    return role === undefined ? {} : { role };
  },
});

const withRoles: StelisConfig = {
  ...config,
  roles: {
    admin: [
      AddRecipe,
      CostRecipe,
      ReadCookbook,
      ReadCosts,
      RecipeAdded,
      RecipeCosted,
    ],
    user: [AddRecipe, ReadCookbook, RecipeAdded],
  },
  handlers: [...handlers, readUserRole],
};

const withTokens: StelisConfig = {
  ...withRoles,
  handlers: [
    ...handlers,
    defineHandler({
      trigger: ReadUserRole,
      handler: async ({ payload }) => {
        asked.push(payload);
        return payload.headers.authorization === "Bearer user-token"
          ? { role: "user" }
          : {};
      },
    }),
  ],
};

const ENTRIES = "?kinds=event&kinds=command";

const stops: (() => Promise<void>)[] = [];

afterEach(async () => {
  await closeLiveStreams();
  while (stops.length > 0) {
    await stops.pop()!();
  }
});

async function serve(app: StelisConfig): Promise<ServedApp> {
  const running = await testApp(app);
  stops.push(() => running.stop());
  return await running.serve();
}

function as(role: string | undefined): Record<string, string> {
  return role === undefined ? {} : { "x-role": role };
}

async function send(
  url: string,
  role: string | undefined,
  type: string,
  path = "/api/commands",
): Promise<Response> {
  return await fetch(`${url}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...as(role) },
    body: JSON.stringify({ type, payload: { title: "Soup" } }),
  });
}

async function ask(
  url: string,
  role: string | undefined,
  name: string,
): Promise<Response> {
  return await fetch(`${url}/api/queries/${name}`, { headers: as(role) });
}

async function postStatus(
  url: string,
  headers: Record<string, string>,
): Promise<number> {
  const body = JSON.stringify({
    type: "AddRecipe",
    payload: { title: "Soup" },
  });
  const req = request(`${url}/api/commands`, {
    method: "POST",
    headers: { ...headers, "content-type": "application/json" },
  });
  req.end(body);
  const [res] = (await once(req, "response")) as [IncomingMessage];
  res.resume();
  return res.statusCode ?? 0;
}

async function readStream(
  url: string,
  role: string | undefined,
  query = "",
): Promise<{ snapshot?: unknown; types: string[] }> {
  const stream = await openLiveStream(url, { headers: as(role), query });
  const messages = await stream.untilCaughtUp();
  await stream.close();
  const snapshot = messages.find((message) => message.type === "snapshot");
  return {
    ...(snapshot === undefined ? {} : { snapshot: snapshot.states }),
    types: events(messages).map((entry) => entry.type),
  };
}

describe("without roles", () => {
  test("a page on the API's own host needs no listed origin", async () => {
    const { url } = await serve(config);
    const host = "tiles.example.workers.dev";
    const origin = `https://${host}`;

    expect(await postStatus(url, { host, origin })).toBe(200);
    expect(await postStatus(url, { host: "other.example", origin })).toBe(403);
    await openLiveStream(url, { origin, headers: { host } });
  });

  test("a page on a listed origin opens the stream without a token", async () => {
    const origin = "https://tiles.example.com";
    const { url } = await serve({
      ...config,
      api: local({ db: "postgres://unused", origins: [origin] }),
    });

    await openLiveStream(url, { origin });
    expect(
      await refusedStatus(url, { origin: "https://other.example.com" }),
    ).toBe(403);
  });

  test("every request has full access", async () => {
    const { url } = await serve(config);

    expect((await send(url, undefined, "CostRecipe")).status).toBe(200);
    expect((await ask(url, undefined, "ReadCosts")).status).toBe(200);
    expect(
      (await fetch(`${url}/api/runs/unknown/success`, { method: "POST" }))
        .status,
    ).toBe(404);
  });
});

describe("with roles", () => {
  test("asks ReadUserRole with the request's url and headers", async () => {
    const { url } = await serve(withRoles);
    asked.length = 0;

    expect(
      (await fetch(`${url}/api/events?limit=1`, { headers: as("user") }))
        .status,
    ).toBe(200);
    expect(asked).toEqual([
      {
        url: `${url}/api/events?limit=1`,
        headers: expect.objectContaining({ "x-role": "user" }) as Record<
          string,
          string
        >,
      },
    ]);
  });

  test("a request with no role, or a role not in the config, is unauthenticated", async () => {
    const { url } = await serve(withRoles);

    const none = await fetch(`${url}/api/events`);
    expect(none.status).toBe(401);
    expect(
      ((await none.json()) as { error: { code: string } }).error.code,
    ).toBe("unauthenticated");
    expect(
      (await fetch(`${url}/api/events`, { headers: as("guest") })).status,
    ).toBe(401);
    expect((await fetch(`${url}/api/health`)).status).toBe(200);
  });

  test("a request is unauthenticated when the ReadUserRole handler throws", async () => {
    const { url } = await serve(withRoles);

    const response = await fetch(`${url}/api/events`, {
      headers: as("broken"),
    });
    expect(response.status).toBe(401);
    expect(
      ((await response.json()) as { error: { code: string } }).error.code,
    ).toBe("unauthenticated");
  });

  test("a role sends only the commands it lists", async () => {
    const { url } = await serve(withRoles);

    expect((await send(url, "user", "AddRecipe")).status).toBe(200);
    expect((await send(url, "user", "CostRecipe")).status).toBe(403);
    expect(
      (await send(url, "user", "CostRecipe", "/api/commands/CostRecipe"))
        .status,
    ).toBe(403);
    expect(
      (
        await send(
          url,
          "user",
          "CostRecipe",
          "/api/runs/r1/commands/CostRecipe",
        )
      ).status,
    ).toBe(403);
    expect((await send(url, "admin", "CostRecipe")).status).toBe(200);
  });

  test("a role asks only the queries it lists", async () => {
    const { url } = await serve(withRoles);

    expect((await ask(url, "user", "ReadCookbook")).status).toBe(200);
    expect((await ask(url, "user", "ReadCosts")).status).toBe(403);
    expect((await ask(url, "admin", ReadUserRole.name)).status).toBe(403);
  });

  test("an awaited command leaves out what the role may not read", async () => {
    const { url } = await serve(withRoles);

    const response = await send(
      url,
      "user",
      "AddRecipe",
      "/api/commands?await=1",
    );
    const outcome = (await response.json()) as {
      status: string;
      caused: Envelope[];
    };

    expect(outcome.status).toBe("done");
    expect(outcome.caused.map((entry) => entry.type)).toEqual(["RecipeAdded"]);
  });

  test("the event log and its stream hold only what the role may read", async () => {
    const { url } = await serve(withRoles);
    await send(url, "admin", "AddRecipe");
    await send(url, "admin", "CostRecipe");

    const listed = (await (
      await fetch(`${url}/api/events`, { headers: as("user") })
    ).json()) as {
      events: Envelope[];
    };
    expect(listed.events.map((entry) => entry.type)).toEqual([
      "RecipeAdded",
      CommandHandled.name,
    ]);
    expect((await readStream(url, "user", ENTRIES)).types).toEqual([
      "AddRecipe",
      "RecipeAdded",
      CommandHandled.name,
    ]);
    expect((await readStream(url, "admin", ENTRIES)).types).toEqual([
      "AddRecipe",
      "RecipeAdded",
      "RecipeCosted",
      CommandHandled.name,
      "CostRecipe",
      "RecipeCosted",
      CommandHandled.name,
    ]);

    const last = async (role: string, type: string) =>
      (
        (await (
          await fetch(`${url}/api/events/last?type=${type}`, {
            headers: as(role),
          })
        ).json()) as { event: Envelope | null }
      ).event?.type ?? null;
    expect(await last("user", "RecipeAdded")).toBe("RecipeAdded");
    expect(await last("user", "RecipeCosted")).toBe(null);
  });

  test("the UI snapshot of a role is folded over what it may read", async () => {
    const running = await testApp(withRoles);
    stops.push(() => running.stop());
    await running.send(AddRecipe.create({ title: "Soup" }));
    const { url } = await running.serve();

    expect((await readStream(url, "user", "?snapshot=./ui")).snapshot).toEqual({
      recipes: ["RecipeAdded"],
    });
    expect((await readStream(url, "admin", "?snapshot=./ui")).snapshot).toEqual(
      {
        recipes: ["RecipeAdded", "RecipeCosted"],
      },
    );
  });

  test("the stream's token reaches ReadUserRole as the Authorization header", async () => {
    const { url } = await serve(withTokens);
    asked.length = 0;

    const stream = await openLiveStream(url, {
      token: "user-token",
      query: ENTRIES,
      headers: { cookie: "session=admin" },
    });
    expect(stream.socket.protocol).toBe("stelis");
    expect(asked).toEqual([
      {
        url: `${url}/api/stream${ENTRIES}`,
        headers: expect.objectContaining({
          authorization: "Bearer user-token",
        }) as Record<string, string>,
      },
    ]);
    expect(asked[0]!.headers["sec-websocket-protocol"]).toBe("stelis");
    expect(asked[0]!.headers.cookie).toBeUndefined();
  });

  test("a page on another origin opens the stream with its token, but not with cookies alone", async () => {
    const { url } = await serve(withTokens);
    const origin = "https://app.example";

    await openLiveStream(url, { origin, token: "user-token" });
    expect(
      await refusedStatus(url, {
        origin,
        headers: { cookie: "session=admin" },
      }),
    ).toBe(403);
  });

  test("a page on a listed origin sends commands and queries with its token", async () => {
    const origin = "https://tiles.example.com";
    const { url } = await serve({
      ...withTokens,
      api: local({ db: "postgres://unused", origins: [origin] }),
    });
    const headers = { origin, authorization: "Bearer user-token" };

    const sent = await fetch(`${url}/api/commands`, {
      method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({ type: "AddRecipe", payload: { title: "Soup" } }),
    });
    expect(sent.status).toBe(200);
    expect(sent.headers.get("access-control-allow-origin")).toBe(origin);
    expect(
      (await fetch(`${url}/api/queries/ReadCosts`, { headers })).status,
    ).toBe(403);
    expect(
      (await fetch(`${url}/api/queries/ReadCookbook`, { headers })).status,
    ).toBe(200);

    const unlisted = await fetch(`${url}/api/commands`, {
      method: "POST",
      headers: { ...headers, origin: "https://other.example.com" },
      body: "",
    });
    expect(unlisted.status).toBe(403);
    expect(
      ((await unlisted.json()) as { error: { code: string } }).error.code,
    ).toBe("foreign_origin");
  });

  test("a handshake with a bad token, or none, is refused", async () => {
    const { url } = await serve(withTokens);

    expect(await refusedStatus(url, { token: "stolen" })).toBe(401);
    expect(await refusedStatus(url)).toBe(401);
    expect(
      await refusedStatus(url, {
        headers: { "sec-websocket-protocol": "stelis, stelis.token.!" },
      }),
    ).toBe(401);
  });

  test("a role gets no terminals list", async () => {
    const { url } = await serve(withRoles);

    const stream = await openLiveStream(url, { headers: as("admin") });
    stream.request({ type: "terminals", watch: true });
    await send(url, "admin", "AddRecipe");
    const messages = await stream.take(3);
    expect(messages.map((message) => message.type)).toEqual([
      "caught-up",
      "event",
      "event",
    ]);
  });

  test("every other route is closed to a role", async () => {
    const { url } = await serve(withRoles);

    const response = await fetch(`${url}/api/runs/x/success`, {
      method: "POST",
      headers: as("admin"),
    });
    expect(response.status).toBe(403);
    expect(
      ((await response.json()) as { error: { code: string } }).error.code,
    ).toBe("forbidden");
  });
});

describe("the machine token", () => {
  const TOKEN = "machine-secret";

  async function serveMcp(): Promise<string> {
    const server = createStelisServer(
      {
        log: {} as EventLog,
        runService: {} as RunService,
        access: { roles: withRoles.roles, token: TOKEN },
        queries: new Queries({
          queries: buildQueryRegistry(stelisQueries),
          handlers: [readUserRole],
          getState: {} as GetState,
        }),
      },
      [
        {
          path: "/mcp",
          handle: (_req, res) => res.json({ ok: true }),
          close: async () => {},
        },
      ],
    );
    const port = await server.listen();
    stops.push(() => server.close());
    return `http://127.0.0.1:${port}`;
  }

  const post = (url: string, headers: Record<string, string>) =>
    fetch(`${url}/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: "{}",
    });

  test("gives full access, where a role is refused", async () => {
    const url = await serveMcp();

    expect((await post(url, { authorization: `Bearer ${TOKEN}` })).status).toBe(
      200,
    );
    expect((await post(url, as("admin"))).status).toBe(403);
    expect((await post(url, { authorization: "Bearer wrong" })).status).toBe(
      401,
    );
    expect((await post(url, { authorization: "Bearer " })).status).toBe(401);
  });

  test("alone asks ReadUserRole", async () => {
    const url = await serveMcp();
    const input = encodeURIComponent(
      JSON.stringify({
        url: "http://localhost/",
        headers: { "x-role": "user" },
      }),
    );
    const readRole = (headers: Record<string, string>) =>
      fetch(`${url}/api/queries/${ReadUserRole.name}?input=${input}`, {
        headers,
      });

    const machine = await readRole({ authorization: `Bearer ${TOKEN}` });
    expect(machine.status).toBe(200);
    expect(await machine.json()).toEqual({ role: "user" });
    expect((await readRole(as("admin"))).status).toBe(403);
  });
});
