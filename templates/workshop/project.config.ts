import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { sh } from "stelisjs";
import {
  CommitIssue,
  MergeIssue,
  RequestApproval,
  RunAgentSession,
  RunProjectCommand,
} from "./commands/commands.ts";
import { repositoryRoot } from "./git/git.ts";
import type { Workshop } from "./workshop.ts";

const root = dirname(fileURLToPath(import.meta.url));
const target = repositoryRoot(resolve(root, "../.."));

const port = Number(process.env.WORKSHOP_PORT ?? 4234);
const uiPort = Number(process.env.WORKSHOP_UI_PORT ?? 4236);
const db = process.env.WORKSHOP_DB ?? "postgres://stelis:stelis@localhost:5433/workshop";

export const workshop: Workshop = {
  root,
  target,
  mainBranch: "main",
  worktreeRoot: `${target}.worktrees`,
  port,
  uiPort,
  url: `http://localhost:${port}`,
  db,
  workflows: [
    {
      id: "implement",
      name: "Implement",
      stages: {
        setup: {
          command: ({ issueNum }) =>
            RunProjectCommand.create({ issueNum, command: "pnpm install && pnpm build" }),
        },
        implement: {
          command: ({ issueNum }) =>
            RunAgentSession.create({ issueNum, promptTemplate: "implementPrompt" }),
        },
        format: {
          command: ({ issueNum }) => RunProjectCommand.create({ issueNum, command: "pnpm format" }),
        },
        lint: {
          command: ({ issueNum }) => RunProjectCommand.create({ issueNum, command: "pnpm lint" }),
          onFail: {
            stage: "implement",
            command: ({ issueNum }, failure) =>
              RunAgentSession.create({
                issueNum,
                session: "last",
                promptTemplate: "failurePrompt",
                failure,
              }),
          },
        },
        test: {
          command: ({ issueNum }) => RunProjectCommand.create({ issueNum, command: "pnpm test" }),
          onFail: {
            stage: "implement",
            command: ({ issueNum }, failure) =>
              RunAgentSession.create({
                issueNum,
                session: "last",
                promptTemplate: "failurePrompt",
                failure,
              }),
          },
        },
        commit: {
          command: ({ issueNum }) =>
            CommitIssue.create({ issueNum, promptTemplate: "commitPrompt" }),
        },
        approveChanges: {
          command: ({ issueNum }) =>
            RequestApproval.create({
              issueNum,
              type: "review",
              preview: sh`node ${join(root, "scripts/preview.ts")}`,
            }),
        },
        merge: {
          command: ({ issueNum, branch = "", worktree = "" }) =>
            MergeIssue.create({
              issueNum,
              command: sh`node ${join(root, "scripts/merge.ts")} ${branch} ${worktree}`,
            }),
          onFail: {
            stage: "implement",
            command: ({ issueNum }, failure) =>
              RunAgentSession.create({
                issueNum,
                session: "new",
                promptTemplate: "rebasePrompt",
                name: "rebase",
                failure,
              }),
          },
        },
      },
    },
    {
      id: "implement-review",
      name: "Implement, review",
      stages: {
        setup: {
          command: ({ issueNum }) =>
            RunProjectCommand.create({ issueNum, command: "pnpm install && pnpm build" }),
        },
        implement: {
          command: ({ issueNum }) =>
            RunAgentSession.create({
              issueNum,
              promptTemplate: "implementPrompt",
              claude: { model: "opus" },
            }),
        },
        review: {
          command: ({ issueNum }) =>
            RunAgentSession.create({
              issueNum,
              promptTemplate: "reviewPrompt",
              claude: { model: "opus" },
            }),
        },
        format: {
          command: ({ issueNum }) => RunProjectCommand.create({ issueNum, command: "pnpm format" }),
        },
        lint: {
          command: ({ issueNum }) => RunProjectCommand.create({ issueNum, command: "pnpm lint" }),
          onFail: {
            stage: "implement",
            command: ({ issueNum }, failure) =>
              RunAgentSession.create({
                issueNum,
                session: "last",
                promptTemplate: "failurePrompt",
                failure,
              }),
          },
        },
        test: {
          command: ({ issueNum }) => RunProjectCommand.create({ issueNum, command: "pnpm test" }),
          onFail: {
            stage: "implement",
            command: ({ issueNum }, failure) =>
              RunAgentSession.create({
                issueNum,
                session: "last",
                promptTemplate: "failurePrompt",
                failure,
              }),
          },
        },
        commit: {
          command: ({ issueNum }) =>
            CommitIssue.create({ issueNum, promptTemplate: "commitPrompt" }),
        },
        approveChanges: {
          command: ({ issueNum }) =>
            RequestApproval.create({
              issueNum,
              type: "review",
              preview: sh`node ${join(root, "scripts/preview.ts")}`,
            }),
        },
        merge: {
          command: ({ issueNum, branch = "", worktree = "" }) =>
            MergeIssue.create({
              issueNum,
              command: sh`node ${join(root, "scripts/merge.ts")} ${branch} ${worktree}`,
            }),
          onFail: {
            stage: "implement",
            command: ({ issueNum }, failure) =>
              RunAgentSession.create({
                issueNum,
                session: "new",
                promptTemplate: "rebasePrompt",
                name: "rebase",
                failure,
              }),
          },
        },
      },
    },
    {
      id: "plan-implement-review",
      name: "Plan, approve, implement, review",
      stages: {
        setup: {
          command: ({ issueNum }) =>
            RunProjectCommand.create({ issueNum, command: "pnpm install && pnpm build" }),
        },
        plan: {
          command: ({ issueNum }) =>
            RunAgentSession.create({
              issueNum,
              promptTemplate: "planPrompt",
              claude: { model: "fable" },
            }),
        },
        approvePlan: {
          command: ({ issueNum }) => RequestApproval.create({ issueNum, type: "plan" }),
        },
        implement: {
          command: ({ issueNum }) =>
            RunAgentSession.create({
              issueNum,
              promptTemplate: "implementPlanPrompt",
              claude: { model: "opus" },
            }),
        },
        review: {
          command: ({ issueNum }) =>
            RunAgentSession.create({
              issueNum,
              promptTemplate: "reviewPlanPrompt",
              claude: { model: "opus" },
            }),
        },
        format: {
          command: ({ issueNum }) => RunProjectCommand.create({ issueNum, command: "pnpm format" }),
        },
        lint: {
          command: ({ issueNum }) => RunProjectCommand.create({ issueNum, command: "pnpm lint" }),
          onFail: {
            stage: "implement",
            command: ({ issueNum }, failure) =>
              RunAgentSession.create({
                issueNum,
                session: "last",
                promptTemplate: "failurePrompt",
                failure,
              }),
          },
        },
        test: {
          command: ({ issueNum }) => RunProjectCommand.create({ issueNum, command: "pnpm test" }),
          onFail: {
            stage: "implement",
            command: ({ issueNum }, failure) =>
              RunAgentSession.create({
                issueNum,
                session: "last",
                promptTemplate: "failurePrompt",
                failure,
              }),
          },
        },
        approveChanges: {
          command: ({ issueNum }) =>
            RequestApproval.create({
              issueNum,
              type: "review",
              preview: sh`node ${join(root, "scripts/preview.ts")}`,
            }),
        },
        commit: {
          command: ({ issueNum }) =>
            CommitIssue.create({ issueNum, promptTemplate: "commitPrompt" }),
        },
        merge: {
          command: ({ issueNum, branch = "", worktree = "" }) =>
            MergeIssue.create({
              issueNum,
              command: sh`node ${join(root, "scripts/merge.ts")} ${branch} ${worktree}`,
            }),
          onFail: {
            stage: "implement",
            command: ({ issueNum }, failure) =>
              RunAgentSession.create({
                issueNum,
                session: "new",
                promptTemplate: "rebasePrompt",
                name: "rebase",
                failure,
              }),
          },
        },
      },
    },
  ],
};
