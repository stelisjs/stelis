import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readFile } from "node:fs/promises";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";

const [prompt, contextHistory, reopened] = process.argv.slice(2);
const messages = JSON.parse(prompt.split("\n\n")[0]);
const client = new Client(
  { name: "file-reader", version: "1" },
  { versionNegotiation: { mode: { pin: "2026-07-28" } } },
);
await client.connect(
  new StreamableHTTPClientTransport(new URL(`${process.env.STELIS_URL}/mcp`), {
    requestInit: {
      headers: {
        "X-Stelis-Chat-Id": process.env.STELIS_CHAT_ID,
        "X-Stelis-Run-Id": process.env.STELIS_RUN_ID,
      },
    },
  }),
);
const call = async (name, args) => {
  const result = await client.callTool({ name, arguments: args });
  if (result.isError) {
    throw new Error(JSON.stringify(result));
  }
  return result.structuredContent;
};
const read = async (entries) =>
  Promise.all(
    entries
      .flatMap((m) => m.attachments ?? [])
      .map(async (a) => ({
        filename: a.filename,
        bytes: await readFile(a.path, "utf8"),
      })),
  );
try {
  const history = await call("stelis_chat_history", { order: "asc" });
  await call("stelis_say", {
    content: JSON.stringify({
      pending: await read(messages),
      context: await read(JSON.parse(contextHistory)),
      history: await read(history.messages),
      reopened: reopened === "true",
    }),
  });
  if (messages.some((m) => m.content === "wait" || m.content === "cli-wait")) {
    const next = messages.some((m) => m.content === "cli-wait")
      ? JSON.parse((await promisify(execFile)("stelis", ["say", "--wait"])).stdout)
      : (await call("stelis_say", { wait: true })).message;
    await call("stelis_say", { content: JSON.stringify({ waited: await read([next]) }) });
  }
  if (messages.some((m) => m.content === "queue")) {
    await new Promise((r) => setTimeout(r, 2000));
  }
} finally {
  await client.close();
}
