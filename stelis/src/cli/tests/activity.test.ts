import {
  afterEach,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from "vite-plus/test";
import {
  startStubServer,
  type StubServer,
} from "../../../test/helpers/stub-server.js";
import { activity } from "../activity.js";

let stub: StubServer;

beforeEach(async () => {
  stub = await startStubServer();
  vi.stubEnv("STELIS_CHANNEL_ID", "c1");
  vi.stubEnv("STELIS_RUN_ID", "s1");
  stub.reply({ status: 200, body: { shown: true } });
});

afterEach(async () => {
  await stub.close();
  vi.unstubAllEnvs();
});

describe("stelis activity", () => {
  test("shows the text for the session named in the environment, and --clear takes it down", async () => {
    await activity("  Searching the web ", { server: stub.url });
    await activity(undefined, { clear: true, server: stub.url });
    expect(stub.requests).toEqual([
      "POST /api/channels/c1/activity",
      "POST /api/channels/c1/activity",
    ]);
  });

  test("explicit session arguments override the environment", async () => {
    await activity("Reading", {
      channel: "other",
      run: "s2",
      server: stub.url,
    });
    expect(stub.requests).toEqual(["POST /api/channels/other/activity"]);
  });

  test("refuses to run without a session, without text, or with text to clear", async () => {
    vi.stubEnv("STELIS_RUN_ID", "");
    await expect(activity("Reading", { server: stub.url })).rejects.toThrow(
      /--channel and --run/,
    );
    vi.stubEnv("STELIS_RUN_ID", "s1");
    await expect(activity(undefined, { server: stub.url })).rejects.toThrow(
      /Nothing to show/,
    );
    await expect(activity("  ", { server: stub.url })).rejects.toThrow(
      /Nothing to show/,
    );
    await expect(
      activity("x", { clear: true, server: stub.url }),
    ).rejects.toThrow(/--clear/);
    expect(stub.requests).toEqual([]);
  });

  test("a refused status reaches the caller", async () => {
    stub.reply({
      status: 404,
      body: { error: { code: "unknown_channel", message: "No channel c1" } },
    });
    await expect(activity("Reading", { server: stub.url })).rejects.toThrow(
      "No channel c1",
    );
  });
});
