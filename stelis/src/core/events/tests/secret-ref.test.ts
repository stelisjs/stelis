import { afterEach, expect, test, vi } from "vite-plus/test";
import { z } from "zod";
import { buildEventRegistry, event, type Envelope } from "../event.js";
import { buildCommandRegistry, command } from "../command.js";
import { EventLog } from "../event-log.js";
import { createLogGetState } from "../get-state.js";
import { projection } from "../projection.js";
import { EACH, secret, secretFields } from "../secret.js";
import { unmanagedSecrets, type Secret, type SecretManager } from "../secret-ref.js";
import { defineHandler, type HandlerDef } from "../../runs/reaction.js";
import { ReactionRouter } from "../../runs/reaction-router.js";
import { stelisEvents } from "../../system/stelis-events.js";
import { MemoryStore } from "../../../testing/memory-store.js";
import { resolveConfig } from "../../config/config.js";

const Connected = event(
  "Connected",
  z.object({
    channel: z.string(),
    token: secret("token").trim().min(1),
    keys: z.array(secret("key")).default([]),
    note: z.unknown().optional(),
  }),
);
const Charged = event(
  "Charged",
  z.object({ amount: z.string().transform(Number), key: secret("key") }),
);
const Noted = event("Noted", z.object({ text: z.string() }));
const Connect = command("Connect", z.object({ token: secret("token").startsWith("tok-") }));
const Reconnect = command("Reconnect", z.object({}));

function setup(secrets: SecretManager) {
  const store = new MemoryStore();
  const log = new EventLog({
    store,
    registry: buildEventRegistry({ ...stelisEvents, Connected, Charged, Noted }),
    commands: buildCommandRegistry({ Connect, Reconnect }),
    secrets,
  });
  return { store, log };
}

async function readAll(log: EventLog, types: string[]): Promise<Envelope[]> {
  const out: Envelope[] = [];
  for await (const e of log.read({ types })) {
    out.push(e);
  }
  return out;
}

function memorySecret() {
  const versions: string[] = [];
  return {
    versions,
    get: async ({ version }: { version?: number }) => versions[(version ?? versions.length) - 1]!,
    set: vi.fn(async (value: string) => {
      const existing = versions.indexOf(value);
      return { version: existing === -1 ? versions.push(value) : existing + 1 };
    }),
  } satisfies Secret & { versions: string[] };
}

let router: ReactionRouter | undefined;
afterEach(async () => {
  await router?.stop();
  router = undefined;
});

function startRouter(log: EventLog, handlers: HandlerDef[]) {
  router = new ReactionRouter({
    log,
    handlers,
    executor: { run: vi.fn(), kill: vi.fn() },
  });
  return router.start();
}

test("finds secret fields through objects, arrays, records and wrappers, after chained checks", () => {
  const schema = z.object({
    token: secret("a").trim().min(1).meta({ title: "Token" }),
    hooks: z.array(z.object({ key: secret("b").optional() })),
    byName: z.record(z.string(), secret("c")).nullable(),
    plain: z.string(),
  });

  expect(secretFields(schema)).toMatchObject([
    { path: ["token"], key: "a" },
    { path: ["hooks", EACH, "key"], key: "b" },
    { path: ["byName", EACH], key: "c" },
  ]);
  expect(z.toJSONSchema(secret("a"))).toMatchObject({ type: "string", writeOnly: true });
});

test("refuses a secret field it cannot place, when the config loads", () => {
  for (const schema of [
    z.object({ either: z.union([secret("a"), z.number()]) }),
    z.object({ upper: secret("a").transform((value) => value.toUpperCase()) }),
    z.object({ pair: z.tuple([secret("a")]) }),
  ]) {
    expect(() =>
      resolveConfig({ db: "unused", events: { Bad: event("Bad", schema) } }, "config.ts"),
    ).toThrow(
      /Event "Bad" in config at "config.ts": A secret\(\) field sits inside a (union|pipe|tuple)/,
    );
  }
  expect(() => secret("")).toThrow(/non-empty key/);
});

test("an external append naming a stored secret is refused; its value is stored", async () => {
  const token = memorySecret();
  const { store, log } = setup({ token });
  await log.append(Connect.create({ token: "tok-1" }), { origin: "test" });

  await expect(
    log.append(
      { kind: "command", type: "Connect", payload: { token: { secretRef: "token", version: 1 } } },
      { origin: "api", external: true },
    ),
  ).rejects.toThrow('Command "Connect" at index 0 names a stored secret.');
  await log.append(Connect.create({ token: "tok-2" }), { origin: "api", external: true });

  expect(store.committed.map((row) => row.payload)).toEqual([
    { token: { secretRef: "token", version: 1 } },
    { token: { secretRef: "token", version: 2 } },
  ]);
});

test("a slow secret manager holds up only its own append", async () => {
  let release!: (value: string) => void;
  const { log } = setup({ token: { get: () => new Promise((resolve) => (release = resolve)) } });

  const waiting = log.append(
    { type: "Connected", payload: { channel: "slow", token: { secretRef: "token" } } },
    { origin: "test" },
  );
  const [other] = await log.append(
    { type: "Noted", payload: { text: "other" } },
    { origin: "test" },
  );
  release("tok-1");
  const [slow] = await waiting;

  expect(other!.position).toBeLessThan(slow!.position);
});

test("a setter may append to the log it stores for", async () => {
  const { store, log } = setup({
    token: {
      get: async () => "tok-1",
      set: async () => {
        await log.append({ type: "Noted", payload: { text: "other" } }, { origin: "audit" });
        return { version: 1 };
      },
    },
  });

  await log.append(
    { type: "Connected", payload: { channel: "c", token: "tok-1" } },
    { origin: "test" },
  );

  expect(store.committed.map((row) => row.type)).toEqual(["Noted", "Connected"]);
});

test("stores a written secret through its setter and logs the reference", async () => {
  const token = memorySecret();
  const key = memorySecret();
  const { store, log } = setup({ token, key });

  await log.append(Connected.create({ channel: "c", token: " tok-a ", keys: ["k1", "k2"] }), {
    origin: "test",
  });

  expect(token.set).toHaveBeenCalledWith("tok-a");
  expect(store.committed[0]!.payload).toEqual({
    channel: "c",
    token: { secretRef: "token", version: 1 },
    keys: [
      { secretRef: "key", version: 1 },
      { secretRef: "key", version: 2 },
    ],
  });
  expect(JSON.stringify(store.committed)).not.toMatch(/tok-a|k1|k2/);
});

test("validates every payload in a batch before any secret is stored", async () => {
  const token = memorySecret();
  const { store, log } = setup({ token, key: memorySecret() });
  const connected = (value: string) => ({
    type: "Connected",
    payload: { channel: "c", token: value },
  });

  await expect(log.append(connected("   "), { origin: "test" })).rejects.toThrow(/token/);
  await expect(
    log.append([connected("tok-a"), { type: "Connected", payload: {} }], { origin: "test" }),
  ).rejects.toThrow(/at index 1/);

  expect(token.set).not.toHaveBeenCalled();
  expect(store.committed).toEqual([]);
});

test("keeps a reference, validated by the value it resolves to", async () => {
  const get = vi.fn(async ({ version }: { version?: number }) => (version === 2 ? "tok-2" : " "));
  const { store, log } = setup({ token: { get } });
  const append = (token: unknown) =>
    log.append({ type: "Connected", payload: { channel: "c", token } }, { origin: "test" });

  await append({ secretRef: "token", version: 2 });

  expect(store.committed[0]!.payload).toEqual({
    channel: "c",
    token: { secretRef: "token", version: 2 },
    keys: [],
  });
  await expect(append({ secretRef: "token", version: 1 })).rejects.toThrow(/token/);
  await expect(append({ secretRef: "other" })).rejects.toThrow(
    /holds secret \\"token\\", not \\"other\\"/,
  );
  expect(store.committed).toHaveLength(1);
});

test("an object shaped like a reference outside a secret field is plain data", async () => {
  const get = vi.fn(async () => "tok-1");
  const { log } = setup({ token: { get } });
  const note = { secretRef: "token" };

  await log.append(
    { type: "Connected", payload: { channel: "c", token: { secretRef: "token" }, note } },
    { origin: "test" },
  );
  const seen = await createLogGetState(log)(
    projection([Connected], {
      initial: (): unknown[] => [],
      reduce: (all, e) => [...all, e.payload],
    }),
  );

  expect(seen).toEqual([{ channel: "c", token: "tok-1", keys: [], note }]);
  await expect(
    log.append({ type: "Connected", payload: { channel: note, token: note } }, { origin: "test" }),
  ).rejects.toThrow(/channel/);
});

test("a secret field without a manager entry refuses a value, so it never reaches the log", async () => {
  const { store, log } = setup({});

  await expect(
    log.append(Connected.create({ channel: "c", token: "tok-plain" }), { origin: "test" }),
  ).rejects.toThrow(/Secret \\"token\\" has no `set` in `secretManager`/);
  await expect(
    log.append(
      { type: "Connected", payload: { channel: "c", token: { secretRef: "token" } } },
      { origin: "test" },
    ),
  ).rejects.toThrow(/Secret \\"token\\" is not in `secretManager`/);
  expect(store.committed).toEqual([]);
  expect(unmanagedSecrets([Connected.schema, Connect.schema], { key: memorySecret() })).toEqual([
    "token",
  ]);
});

test("refuses to write a secret whose manager entry has no setter", async () => {
  const { store, log } = setup({ token: { get: async () => "tok" } });

  await expect(log.append(Connect.create({ token: "tok-x" }), { origin: "test" })).rejects.toThrow(
    /has no `set`/,
  );
  expect(store.committed).toEqual([]);
});

test("a read resolves the references its state keeps, each secret and version fetched once", async () => {
  const get = vi.fn(async ({ version }: { version?: number }) => ` tok-v${version} `);
  const { log } = setup({ token: { get }, key: { get: async () => "k-1" } });
  const payload = {
    channel: "c",
    token: { secretRef: "token", version: 3 },
    keys: [{ secretRef: "key" }],
  };
  await log.append(
    [
      { type: "Connected", payload },
      { type: "Connected", payload },
    ],
    { origin: "test" },
  );
  get.mockClear();

  const seen = await createLogGetState(log)(
    projection([Connected], {
      initial: (): unknown[] => [],
      reduce: (all, e) => [...all, e.payload],
    }),
  );

  expect(seen).toEqual([
    { channel: "c", token: "tok-v3", keys: ["k-1"] },
    { channel: "c", token: "tok-v3", keys: ["k-1"] },
  ]);
  expect(get).toHaveBeenCalledTimes(1);
  const [raw] = await readAll(log, ["Connected"]);
  expect(raw!.payload).toMatchObject({ token: { secretRef: "token", version: 3 } });
});

test("a read fails when the resolved value breaks the schema", async () => {
  let value = "tok-1";
  const { log } = setup({ token: { get: async () => value } });
  await log.append(
    { type: "Connected", payload: { channel: "c", token: { secretRef: "token" } } },
    { origin: "test" },
  );
  value = "  ";

  const latest = projection([Connected], {
    initial: (): unknown => undefined,
    reduce: (_, e) => (e.payload as { token: unknown }).token,
  });

  await expect(createLogGetState(log)(latest)).rejects.toThrow(/too_small|>=1/);
});

test("a read fetches no reference its state drops", async () => {
  let destroyed = false;
  const get = vi.fn(async ({ version }: { version?: number }) => {
    if (destroyed && version === 1) {
      throw new Error("Version 1 was destroyed.");
    }
    return `tok-v${version}`;
  });
  const { log } = setup({ token: { get } });
  for (const version of [1, 2]) {
    await log.append(
      { type: "Connected", payload: { channel: "c", token: { secretRef: "token", version } } },
      { origin: "test" },
    );
  }
  destroyed = true;
  get.mockClear();

  const getState = createLogGetState(log);
  const latest = await getState(
    projection([Connected], {
      initial: () => "",
      reduce: (_, e) => (e.payload as { token: string }).token,
    }),
  );
  const count = await getState(projection([Connected], { initial: () => 0, reduce: (n) => n + 1 }));

  expect(latest).toBe("tok-v2");
  expect(count).toBe(2);
  expect(get.mock.calls).toEqual([[{ version: 2 }]]);
});

test("a read leaves a state without kept references as the reducer built it", async () => {
  const { log } = setup({ token: { get: async () => "tok-1" } });
  await log.append(
    { type: "Connected", payload: { channel: "c", token: { secretRef: "token" } } },
    { origin: "test" },
  );
  const channels = new Map([["c", { name: "c" }]]);

  const kept = await createLogGetState(log)(
    projection([Connected], {
      initial: () => ({ channels, tokens: new Map<string, string>() }),
      reduce: (state, e) => ({
        ...state,
        tokens: new Map([["c", (e.payload as { token: string }).token]]),
      }),
    }),
  );

  expect(kept.channels).toBe(channels);
  expect(kept.tokens.get("c")).toBe("tok-1");
});

test("a read checks only the resolved values, leaving the rest as stored", async () => {
  const { log } = setup({ key: { get: async () => " k-1 " }, token: { get: async () => "tok" } });
  await log.append(
    [
      { type: "Charged", payload: { amount: "5", key: { secretRef: "key" } } },
      {
        type: "Connected",
        payload: { channel: "c", token: { secretRef: "token" }, keys: [{ secretRef: "key" }] },
      },
    ],
    { origin: "test" },
  );
  const stored = await readAll(log, ["Charged", "Connected"]);
  (stored[1]!.payload as { channel?: string }).channel = undefined;

  const [charged, connected] = await Promise.all(stored.map((e) => log.resolveSecrets(e)));

  expect(charged!.payload).toEqual({ amount: 5, key: " k-1 " });
  expect(connected!.payload).toMatchObject({ channel: undefined, keys: [" k-1 "] });
});

test("a handler receives its trigger resolved", async () => {
  const token = memorySecret();
  const { store, log } = setup({ token });
  const received: Envelope[] = [];
  await startRouter(log, [
    defineHandler({ trigger: Connect, handler: async (sent) => void received.push(sent) }),
  ]);

  const [sent] = await log.append(Connect.create({ token: "tok-new" }), { origin: "test" });
  const outcome = await router!.awaitCommand(sent!, new AbortController().signal);

  expect(outcome.status).toBe("done");
  expect(received.map((e) => e.payload)).toEqual([{ token: "tok-new" }]);
  expect(sent!.payload).toEqual({ token: { secretRef: "token", version: 1 } });
  expect(JSON.stringify(store.committed)).not.toContain("tok-new");
});

test("re-emitting a received secret logs the version its setter already holds", async () => {
  const token = memorySecret();
  const { store, log } = setup({ token, key: memorySecret() });
  await startRouter(log, [
    defineHandler({
      trigger: Connect,
      handler: async (sent, ctx) => {
        await ctx.emit(Connected.create({ channel: "c", token: sent.payload.token }));
      },
    }),
  ]);

  const [sent] = await log.append(Connect.create({ token: "tok-1" }), { origin: "test" });
  await router!.awaitCommand(sent!, new AbortController().signal);

  expect(token.versions).toEqual(["tok-1"]);
  expect(store.committed.map((row) => row.payload)).toEqual([
    { token: { secretRef: "token", version: 1 } },
    { channel: "c", token: { secretRef: "token", version: 1 }, keys: [] },
    { commandId: sent!.id, command: "Connect" },
  ]);
});

test("a handler awaiting a command reads the events it caused resolved", async () => {
  const { log } = setup({ token: memorySecret(), key: memorySecret() });
  let caused: unknown[] = [];
  await startRouter(log, [
    defineHandler({
      trigger: Connect,
      handler: async (sent, ctx) => {
        await ctx.emit(Connected.create({ channel: "c", token: sent.payload.token }));
      },
    }),
    defineHandler({
      trigger: Reconnect,
      handler: async (_, ctx) => {
        const outcome = await ctx.sendCommand(Connect.create({ token: "tok-5" }));
        caused = outcome.caused.map((e) => e.payload);
      },
    }),
  ]);

  const [sent] = await log.append(Reconnect.create({}), { origin: "test" });
  await router!.awaitCommand(sent!, new AbortController().signal);

  expect(caused).toEqual([{ channel: "c", token: "tok-5", keys: [] }]);
});
