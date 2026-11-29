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
import { say } from "../say.js";
import { run } from "../run.js";

let stub!: StubServer;
let logged: string[];

beforeEach(async () => {
  stub = await startStubServer();
  logged = [];
  vi.spyOn(console, "log").mockImplementation(
    (line: string) => void logged.push(line),
  );
});

afterEach(async () => {
  await stub.close();
  vi.restoreAllMocks();
  delete process.env.STELIS_CHANNEL_ID;
  delete process.env.STELIS_RUN_ID;
});

describe("stelis say", () => {
  test("posts the message for the session named in the environment", async () => {
    process.env.STELIS_CHANNEL_ID = "c1";
    process.env.STELIS_RUN_ID = "s1";
    stub.reply({ status: 202, body: {} });

    await say("hello", { server: stub.url });

    expect(stub.requests).toEqual(["POST /api/channels/c1/say"]);
    expect(logged).toEqual([]);
  });

  test("refuses to run without a channel, a session, or anything to do", async () => {
    await expect(say("x", { run: "s1", server: stub.url })).rejects.toThrow(
      /needs the channel/,
    );
    await expect(say("x", { channel: "c1", server: stub.url })).rejects.toThrow(
      /speaks for a session/,
    );
    await expect(
      say(undefined, { channel: "c1", run: "s1", server: stub.url }),
    ).rejects.toThrow(/Nothing to say/);
    expect(stub.requests).toEqual([]);
  });
});

describe("stelis run", () => {
  test("sends the tool with its input and prints the reply", async () => {
    stub.reply({
      status: 202,
      body: { commandId: "cmd-1", status: "pending" },
    });
    await run("Rebase", {
      input: '{"branch":"main"}',
      channel: "c1",
      run: "s1",
      server: stub.url,
    });
    expect(stub.requests).toEqual(["POST /api/channels/c1/tools"]);
    expect(logged).toEqual(['{"commandId":"cmd-1","status":"pending"}']);
  });

  test("prints the zod issues behind rejected input", async () => {
    stub.reply({
      status: 400,
      body: {
        error: {
          code: "invalid_tool_input",
          message: 'Input for tool "Rebase" is invalid.',
          details: [
            { path: ["branch"], message: "Invalid input: expected string" },
          ],
        },
      },
    });
    await expect(
      run("Rebase", {
        input: "{}",
        channel: "c1",
        run: "s1",
        server: stub.url,
      }),
    ).rejects.toThrow(
      /Rebase" is invalid\.\n {2}branch: Invalid input: expected string/,
    );
  });

  test("needs a tool name and a session", async () => {
    await expect(run(undefined, { server: stub.url })).rejects.toThrow(/Usage/);
    await expect(run("Rebase", { server: stub.url })).rejects.toThrow(
      /STELIS_CHANNEL_ID and STELIS_RUN_ID/,
    );
  });
});
