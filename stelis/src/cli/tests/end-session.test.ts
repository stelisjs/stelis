import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import {
  startStubServer,
  type StubServer,
} from "../../../test/helpers/stub-server.js";
import { endSession } from "../end-session.js";

let stub: StubServer;

beforeEach(async () => {
  stub = await startStubServer();
  vi.stubEnv("STELIS_CHANNEL_ID", "");
  vi.stubEnv("STELIS_RUN_ID", "");
});

afterEach(async () => {
  await stub.close();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

test("the hook ends its session using the host's environment", async () => {
  vi.stubEnv("STELIS_CHANNEL_ID", "chat");
  vi.stubEnv("STELIS_RUN_ID", "run");
  const printed = vi.spyOn(console, "log").mockImplementation(() => {});
  stub.reply({ status: 200, body: { done: true } });
  await endSession({ server: stub.url });
  expect(stub.requests).toEqual(["POST /api/channels/chat/done"]);
  expect(printed).not.toHaveBeenCalled();
});

test("explicit session arguments override the environment", async () => {
  vi.stubEnv("STELIS_CHANNEL_ID", "other-chat");
  vi.stubEnv("STELIS_RUN_ID", "other-run");
  stub.reply({ status: 200, body: { done: true } });
  await endSession({ channel: "chat", run: "run", server: stub.url });
  expect(stub.requests).toEqual(["POST /api/channels/chat/done"]);
});

function stopHookInput(backgroundTaskTypes: string[]): string {
  return JSON.stringify({
    background_tasks: backgroundTaskTypes.map((type) => ({ type })),
  });
}

test("a turn that ends with a background agent running leaves the session running", async () => {
  await endSession(
    { channel: "chat", run: "run", server: stub.url },
    stopHookInput(["subagent"]),
  );
  expect(stub.requests).toEqual([]);
});

test.each([
  ["no background task", stopHookInput([])],
  ["only a background shell", stopHookInput(["shell"])],
  ["no JSON", "not json"],
])(
  "a turn that ends with no background agent running ends the session: %s",
  async (_name, input) => {
    stub.reply({ status: 200, body: { done: true } });
    await endSession({ channel: "chat", run: "run", server: stub.url }, input);
    expect(stub.requests).toEqual(["POST /api/channels/chat/done"]);
  },
);

test("missing session context is rejected before making a request", async () => {
  await expect(endSession({ server: stub.url })).rejects.toThrow(
    /--channel and --run/,
  );
  await expect(
    endSession({ channel: "chat", server: stub.url }),
  ).rejects.toThrow(/--channel and --run/);
  await expect(endSession({ run: "run", server: stub.url })).rejects.toThrow(
    /--channel and --run/,
  );
  expect(stub.requests).toEqual([]);
});

test("a completion failure reaches the hook", async () => {
  stub.reply({
    status: 400,
    body: { error: { code: "not_a_session", message: "Wrong session" } },
  });
  await expect(
    endSession({ channel: "chat", run: "run", server: stub.url }),
  ).rejects.toThrow("Wrong session");
});
