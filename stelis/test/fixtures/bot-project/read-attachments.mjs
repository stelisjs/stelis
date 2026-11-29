import { readFile } from "node:fs/promises";
import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";

const [prompt] = process.argv.slice(2);
const channelId = process.env.STELIS_CHANNEL_ID;
const ATTACHMENTS = /^ {8}attachments \(.*?\): (.*)$/;
const pending = prompt
  .split("\n")
  .map((line) => ATTACHMENTS.exec(line))
  .filter((match) => match !== null)
  .map((match) => ({ attachments: JSON.parse(match[1]) }));
const contents = prompt
  .split("\n")
  .map((line) => /^ {4}from:user (.*)$/.exec(line)?.[1])
  .filter((content) => content !== undefined);
const client = new Client(
  { name: "file-reader", version: "1" },
  { versionNegotiation: { mode: { pin: "2026-07-28" } } },
);
await client.connect(
  new StreamableHTTPClientTransport(new URL(`${process.env.STELIS_URL}/mcp`), {
    requestInit: {
      headers: { "X-Stelis-Run-Id": process.env.STELIS_RUN_ID },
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
  const history = await call("getMessages", { channelId, size: 100 });
  await call("sendMessage", {
    target: channelId,
    message: JSON.stringify({
      pending: await read(pending),
      history: await read(history.messages),
    }),
  });
  if (contents.includes("queue")) {
    await new Promise((r) => setTimeout(r, 2000));
  }
} finally {
  await client.close();
}
