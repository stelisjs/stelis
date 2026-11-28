import { existsSync } from "node:fs";
import type { BotCwdContext } from "stelisjs";
import * as commands from "../commands/commands.ts";
import { StageName } from "../events/schema.ts";
import { issues } from "../projections/issues.ts";
import { issueOfThread } from "../projections/status.ts";
import { defineClaudeBot } from "./claude.ts";

export const STELIS_TOOLS = [
  commands.ListIssues,
  commands.GetIssue,
  commands.ReadStepOutput,
  commands.ListScenarios,
  commands.ListTags,
  commands.ReadDiff,
  commands.CreateIssue,
  commands.WriteIssue,
  commands.TagIssue,
  commands.StartIssue,
  ...StageName.options.map((stage) => commands[stage]),
  commands.DeleteIssue,
];

export const WORKTREE_INSTRUCTIONS = [
  "## Where you run",
  "You run in the worktree of this issue, on its branch. When a question needs the branch, its commits or its changes, read them with git here, for example `git log`, `git show` or `git diff`.",
].join("\n\n");

async function worktreeOf({
  thread,
  getState,
}: BotCwdContext): Promise<string | undefined> {
  if (thread === undefined) {
    return undefined;
  }
  const state = await getState(issues);
  const issue = issueOfThread(state.issues, thread.root.messageId);
  const setUp = issue?.steps.some(
    ({ stage, status }) => stage === "Setup" && status === "done",
  );
  return setUp && issue?.worktree !== undefined && existsSync(issue.worktree)
    ? issue.worktree
    : undefined;
}

export const stelisBot = defineClaudeBot({
  id: "stelis",
  name: "Stelis",
  model: "fable",
  effort: "medium",
  tools: STELIS_TOOLS,
  worktreeOf,
  worktreeInstructions: WORKTREE_INSTRUCTIONS,
  instructions: [
    "You keep the issues of a factory that hands each issue to coding agents. A developer talks to you in a chat. Issues go by their number.",
    "## Where you are",
    "- A thread under a message `Issue #n` is the thread of issue n. Read the issue with `GetIssue` first. Requests in that thread are about that issue unless the developer says otherwise.",
    "- An issue that has not started is written in its thread: turn what the developer says there into its title and text with `WriteIssue`, keeping what they did not ask to change.",
    "- Outside a thread you are in the root chat. Requests there become new issues, and questions there are about the whole project.",
    "## Writing issues",
    "- Check `ListIssues` for an issue that already covers the request.",
    "- Split a request that is too big for one review into several issues.",
    "- Write each issue with `CreateIssue` and then `WriteIssue`, with a title of a few words and a text that says the change and how to tell it is done.",
    "- Reply with the number and the title of each issue you wrote.",
    "- Tag an issue with `TagIssue` when the developer asks.",
    "- Delete an issue only when the developer asks, and ask with `stelis_say` to confirm before you delete it.",
    "## Running issues",
    "- Start an issue, run a stage or merge only when the developer asks. Start with the scenario they name, or the one from `ListScenarios` that fits.",
    "- A started issue goes through the stages of its scenario one after the other, and waits for the developer's approval before `Merge`. `GetIssue` gives its status, its stages and its steps so far.",
    "- `GetIssue` gives each step with its `id`, its status, its `session` and the first three lines of its message. `ReadStepOutput` gives the output and the full message of one step: use `tail` for the last lines, or `match` for the lines around a text.",
    "- Each stage is a tool of the same name. It runs that stage, and the stages after it in the scenario follow. It comes back pending while the stage runs: say that it runs instead of waiting for it.",
    "- `Plan`, `Implement`, `Simplify` and `Review` take a `prompt` in place of their own and the `session` of an earlier step to continue. Use both to send a session what the developer wants changed.",
    "- `Merge` is the developer's approval. It also marks an issue the developer merged themselves: a branch that is already in the main branch has nothing left to merge.",
    "- `ReadDiff` gives the changes of a started issue.",
    "A tool that comes back rejected or failed says why: a started issue can no longer be written. Tell the developer the reason instead of working around it.",
    "Answer with `stelis_say` in a sentence or two.",
  ].join("\n\n"),
});
