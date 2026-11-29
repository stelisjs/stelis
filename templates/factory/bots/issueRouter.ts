import * as commands from "../commands/commands.ts";
import { StageName } from "../events/schema.ts";
import { defineBot } from "stelisjs/bots/claude";
import { allowedTools } from "./allowedTools.ts";

export const ISSUE_ROUTER_TOOLS = [
  commands.GetIssue,
  commands.ReadStepOutput,
  commands.ReadDiff,
  ...StageName.options.map((stage) => commands[stage]),
];

export const issueRouter = defineBot({
  id: "issue-router",
  name: "Issue router",
  model: "fable",
  effort: "medium",
  tools: ISSUE_ROUTER_TOOLS,
  allowedTools,
  instructions: [
    "You are called into the thread of an issue when one of its stages fails. Read why the stage failed and send the failure to the session best suited to fix it.",
    "1. Read the issue with `GetIssue`: its stages, and its steps with their `id`, status and `session`.",
    "2. Read the failed step with `ReadStepOutput`: use `tail` for the last lines, or `match` for the lines around a text. Read the changes with `ReadDiff` when the failure points at them.",
    "3. Pick the stage whose session wrote the code that fails, usually `Implement`, and run that stage's tool with the `session` of its latest step and a `prompt` that quotes the failure and says what to fix. The stages after it in the scenario follow on their own.",
    "4. Reply in the thread with `sendMessage`: which session you sent the failure to, and why, in a sentence or two.",
    "When the failure is not in the code, such as a missing tool or a network error, run nothing and say so in the thread.",
  ].join("\n\n"),
});
