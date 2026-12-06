import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vite-plus/test";
import { resolveClaudeAgent } from "../claude-agent.js";

let cwd: string;
beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), "claude-agent-"));
});
afterEach(async () => await rm(cwd, { recursive: true, force: true }));

test("paths become absolute from the app's root, and the rest stays", () => {
  expect(
    resolveClaudeAgent(
      {
        model: "opus",
        pluginDirs: ["plugin", "/home/me/skills"],
        mcpConfig: ["servers.json"],
        allowedTools: ["Read"],
      },
      "/app",
    ),
  ).toEqual({
    model: "opus",
    pluginDirs: ["/app/plugin", "/home/me/skills"],
    mcpConfig: ["/app/servers.json"],
    allowedTools: ["Read"],
  });
});

test("the .mcp.json of the cwd is added with its servers allowed", async () => {
  const file = join(cwd, ".mcp.json");
  await writeFile(
    file,
    JSON.stringify({ mcpServers: { jobs: { command: "jobs" }, mail: {} } }),
  );
  expect(resolveClaudeAgent({ cwd, allowedTools: ["Read"] }, "/app")).toEqual({
    cwd,
    pluginDirs: [],
    mcpConfig: [file],
    allowedTools: ["Read", "mcp__jobs", "mcp__mail"],
  });
});

test("a cwd without a .mcp.json adds no MCP servers", () => {
  expect(resolveClaudeAgent({ cwd }, "/app")).toEqual({
    cwd,
    pluginDirs: [],
    mcpConfig: [],
    allowedTools: [],
  });
});
