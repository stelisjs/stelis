import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vite-plus/test";
import { readFolderMcp } from "../folder-mcp.js";

let folder: string;
let file: string;
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), "folder-mcp-"));
  file = join(folder, ".mcp.json");
});
afterEach(async () => await rm(folder, { recursive: true, force: true }));

const write = (content: unknown) =>
  writeFile(
    file,
    typeof content === "string" ? content : JSON.stringify(content),
  );

test("the folder's .mcp.json goes to --mcp-config with each of its servers allowed", async () => {
  await write({
    mcpServers: { playwright: { command: "npx" }, "web.search": {} },
  });
  expect(readFolderMcp(folder)).toEqual({
    config: file,
    allowedTools: ["mcp__playwright", "mcp__web_search"],
  });
});

test("a folder without a .mcp.json, or whose file has no servers, gives none", async () => {
  expect(readFolderMcp(folder)).toBeUndefined();
  await write({});
  expect(readFolderMcp(folder)).toBeUndefined();
  await write({ mcpServers: {} });
  expect(readFolderMcp(folder)).toBeUndefined();
});

test("a server named stelis is left out, so the app's own stays", async () => {
  const playwright = { command: "npx", args: ["@playwright/mcp"] };
  await write({ mcpServers: { stelis: { url: "x" }, playwright } });
  const servers = readFolderMcp(folder)!;
  expect(JSON.parse(servers.config)).toEqual({ mcpServers: { playwright } });
  expect(servers.allowedTools).toEqual(["mcp__playwright"]);

  await write({ mcpServers: { stelis: { url: "x" } } });
  expect(readFolderMcp(folder)).toBeUndefined();
});

test("a file that is not valid JSON is refused with its path", async () => {
  await write("{ mcpServers: ");
  expect(() => readFolderMcp(folder)).toThrow(`${file} is not valid JSON: `);
});

test("a file whose mcpServers is not an object is refused with its path", async () => {
  await write({ mcpServers: ["playwright"] });
  expect(() => readFolderMcp(folder)).toThrow(
    `${file}: mcpServers must be an object.`,
  );
});
