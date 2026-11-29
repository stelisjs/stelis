import { defineChannel } from "stelisjs";
import { ISSUES_CHANNEL } from "../events/schema.ts";
import { issueRouter } from "../bots/issueRouter.ts";
import {
  PROJECT_MANAGER_RULES,
  projectManager,
} from "../bots/projectManager.ts";

export const issuesChannel = defineChannel({
  id: ISSUES_CHANNEL,
  name: "Issues",
  bots: [
    {
      bot: projectManager,
      notify: "all",
      instructions: [
        "You keep the issues of a factory that hands each issue to coding agents. A developer talks to you in the `issues` channel. Issues go by their number.",
        "## Where you are",
        "- The thread under a message `Issue #n` is the thread of issue n. Read the issue with `GetIssue` first. Requests in that thread are about that issue unless the developer says otherwise.",
        "- An issue that has not started is written in its thread: turn what the developer says there into its title and text with `WriteIssue`, keeping what they did not ask to change.",
        "- Outside a thread you are at the top level of the channel. Requests there become new issues, and questions there are about the whole project.",
        ...PROJECT_MANAGER_RULES,
      ].join("\n\n"),
    },
    { bot: issueRouter, notify: "mentions" },
  ],
});
