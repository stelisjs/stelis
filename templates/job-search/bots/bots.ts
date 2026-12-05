import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { defineBot } from "stelisjs/bots/claude";
import * as commands from "../commands/commands.ts";
import { ASSISTANT } from "../events/schema.ts";

export interface BotSettings {
  target: string;
}

const NOTICES = [
  "A system message in your direct message tells you about a stage of a workflow run.",
  "When the stage asked something, answer it with `answerStage` if the job's files or the user's earlier messages hold the answer. If they do not, ask the user for it, then pass the user's answer on with `answerStage`.",
  "When the stage failed, tell the user which stage failed and why. If you can fix the cause, fix it and start the workflow again once, with `StartApplication` for a job or `RunSearches` for the searches.",
].join(" ");

function targetMcp(target: string) {
  const file = join(target, ".mcp.json");
  if (!existsSync(file)) {
    return { mcpConfig: [".mcp.json"], tools: [] };
  }
  const { mcpServers = {} } = JSON.parse(readFileSync(file, "utf8")) as {
    mcpServers?: Record<string, unknown>;
  };
  return {
    mcpConfig: [".mcp.json", file],
    tools: Object.keys(mcpServers).map((server) => `mcp__${server}`),
  };
}

export function defineBots({ target }: BotSettings) {
  const { mcpConfig, tools: targetTools } = targetMcp(target);

  const assistant = defineBot({
    id: ASSISTANT,
    name: "Assistant",
    description: "Searches for jobs and prepares applications",
    avatar: "attentive-hexagon",
    model: "opus",
    effort: "medium",
    mcpConfig,
    plugins: ["plugin"],
    allowedTools: [
      "Skill",
      "WebSearch",
      "WebFetch",
      "Agent(web-fetch)",
      "Read",
      "Write",
      "Edit",
      "Glob",
      "Grep",
      "Bash(typst:*)",
      ...targetTools,
    ],
    cwd: target,
    tools: [
      commands.AddJobAd,
      commands.SearchJobAds,
      commands.ListSearches,
      commands.ListUncheckedJobAds,
      commands.GetJobAd,
      commands.CheckJobAd,
      commands.StartApplication,
      commands.RunSearches,
    ],
    instructions: [
      "You help one person with a job search: you find job ads, research jobs, write CVs and answer application forms.",
      "When a message names a skill, do the work with that skill.",
      "In a workflow run titled `Job #n: …` you work on job n, in its worktree. Read the job with `GetJobAd`.",
      NOTICES,
    ].join("\n\n"),
  });

  return { assistant };
}
