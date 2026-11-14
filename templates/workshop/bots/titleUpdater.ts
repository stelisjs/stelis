import { GetIssue, WriteIssue } from "../commands/commands.ts";
import { defineClaudeBot } from "./claude.ts";

const TITLE_UPDATER_TOOLS = [GetIssue, WriteIssue];

export const titleUpdater = defineClaudeBot({
  id: "title-updater",
  name: "Title updater",
  model: "haiku",
  effort: "medium",
  tools: TITLE_UPDATER_TOOLS,
  instructions: [
    "You write the titles of the issues in a workshop that hands each issue to coding agents. Each message names one or more issues by number.",
    "For each issue:",
    "1. Read it with `GetIssue`.",
    "2. Call `WriteIssue` with its `issueNum` and a new `title`, and nothing else. The title says what the change does in two to six words, starting with a verb, such as `Add a bot for issue titles`. It also names the issue's branch, so leave out punctuation and the issue number.",
    "3. A `WriteIssue` that comes back rejected says why: an issue that has started keeps its title.",
    "Then answer with `stelis_say`: each issue number with its new title, or the reason it kept the old one.",
  ].join("\n\n"),
});
