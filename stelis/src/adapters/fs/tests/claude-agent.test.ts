import { expect, test } from "vite-plus/test";
import { resolveClaudeAgent } from "../claude-agent.js";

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

test("a relative cwd becomes absolute from the app's root", () => {
  expect(resolveClaudeAgent({ cwd: "target" }, "/app")).toEqual({
    cwd: "/app/target",
    pluginDirs: [],
    mcpConfig: [],
    allowedTools: [],
  });
});
