import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { sh } from "stelisjs";
import {
  CommitIssue,
  MergeIssue,
  RecordScreenshots,
  RequestApproval,
  RunIssueSession,
  RunProjectCommand,
} from "./commands/commands.ts";
import { repositoryRoot } from "./git/git.ts";
import type { Workshop } from "./workshop.ts";

const root = dirname(fileURLToPath(import.meta.url));
const target = repositoryRoot(resolve(root, "../.."));

const port = Number(process.env.WORKSHOP_PORT ?? 4234);
const uiPort = Number(process.env.WORKSHOP_UI_PORT ?? 4236);
const db = process.env.WORKSHOP_DB;

export const workshop: Workshop = {
  root,
  target,
  mainBranch: "main",
  worktreeRoot: `${target}.worktrees`,
  port,
  uiPort,
  url: `http://localhost:${port}`,
  db,
  recordings: ["todos", "tiles", "cookbook", "workshop"].map(
    (template) => `templates/${template}/.stelis/recordings`,
  ),
  workflows: [
    {
      id: "implement",
      name: "Implement",
      stages: {
        setup: {
          command: ({ issueNum }) =>
            RunProjectCommand.create({
              issueNum,
              command: "pnpm install && pnpm build",
            }),
        },
        implement: {
          command: ({ issueNum }) =>
            RunIssueSession.create({ issueNum, sessionType: "implement" }),
          retryable: false,
        },
        format: {
          command: ({ issueNum }) =>
            RunProjectCommand.create({ issueNum, command: "pnpm format" }),
        },
        lint: {
          command: ({ issueNum }) =>
            RunProjectCommand.create({ issueNum, command: "pnpm lint" }),
          onFail: {
            stage: "implement",
            command: ({ issueNum }, failure) =>
              RunIssueSession.create({
                issueNum,
                sessionType: "implement",
                failure,
              }),
          },
        },
        test: {
          command: ({ issueNum }) =>
            RunProjectCommand.create({ issueNum, command: "pnpm test" }),
          onFail: {
            stage: "implement",
            command: ({ issueNum }, failure) =>
              RunIssueSession.create({
                issueNum,
                sessionType: "implement",
                failure,
              }),
          },
        },
        commit: {
          command: ({ issueNum }) =>
            CommitIssue.create({ issueNum, sessionType: "commit" }),
        },
        screenshots: {
          command: ({ issueNum }) =>
            RecordScreenshots.create({
              issueNum,
              sessionType: "screenshots",
              claude: { model: "sonnet" },
            }),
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
          onFail: "commit",
        },
      },
    },
    {
      id: "implement-review",
      name: "Implement, review",
      stages: {
        setup: {
          command: ({ issueNum }) =>
            RunProjectCommand.create({
              issueNum,
              command: "pnpm install && pnpm build",
            }),
        },
        implement: {
          command: ({ issueNum }) =>
            RunIssueSession.create({
              issueNum,
              sessionType: "implement",
              claude: { model: "opus" },
            }),
          retryable: false,
        },
        review: {
          command: ({ issueNum }) =>
            RunIssueSession.create({
              issueNum,
              sessionType: "review",
              claude: { model: "opus" },
            }),
        },
        format: {
          command: ({ issueNum }) =>
            RunProjectCommand.create({ issueNum, command: "pnpm format" }),
        },
        lint: {
          command: ({ issueNum }) =>
            RunProjectCommand.create({ issueNum, command: "pnpm lint" }),
          onFail: {
            stage: "implement",
            command: ({ issueNum }, failure) =>
              RunIssueSession.create({
                issueNum,
                sessionType: "implement",
                failure,
              }),
          },
        },
        test: {
          command: ({ issueNum }) =>
            RunProjectCommand.create({ issueNum, command: "pnpm test" }),
          onFail: {
            stage: "implement",
            command: ({ issueNum }, failure) =>
              RunIssueSession.create({
                issueNum,
                sessionType: "implement",
                failure,
              }),
          },
        },
        commit: {
          command: ({ issueNum }) =>
            CommitIssue.create({ issueNum, sessionType: "commit" }),
        },
        screenshots: {
          command: ({ issueNum }) =>
            RecordScreenshots.create({
              issueNum,
              sessionType: "screenshots",
              claude: { model: "sonnet" },
            }),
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
          onFail: "commit",
        },
      },
    },
    {
      id: "plan-implement-review",
      name: "Plan, approve, implement, review",
      stages: {
        setup: {
          command: ({ issueNum }) =>
            RunProjectCommand.create({
              issueNum,
              command: "pnpm install && pnpm build",
            }),
        },
        plan: {
          command: ({ issueNum }) =>
            RunIssueSession.create({
              issueNum,
              sessionType: "plan",
              claude: { model: "fable" },
            }),
        },
        approvePlan: {
          command: ({ issueNum }) =>
            RequestApproval.create({ issueNum, type: "plan" }),
        },
        implement: {
          command: ({ issueNum }) =>
            RunIssueSession.create({
              issueNum,
              sessionType: "implementPlan",
              claude: { model: "opus" },
            }),
          retryable: false,
        },
        review: {
          command: ({ issueNum }) =>
            RunIssueSession.create({
              issueNum,
              sessionType: "reviewPlan",
              claude: { model: "opus" },
            }),
        },
        format: {
          command: ({ issueNum }) =>
            RunProjectCommand.create({ issueNum, command: "pnpm format" }),
        },
        lint: {
          command: ({ issueNum }) =>
            RunProjectCommand.create({ issueNum, command: "pnpm lint" }),
          onFail: {
            stage: "implement",
            command: ({ issueNum }, failure) =>
              RunIssueSession.create({
                issueNum,
                sessionType: "implement",
                failure,
              }),
          },
        },
        test: {
          command: ({ issueNum }) =>
            RunProjectCommand.create({ issueNum, command: "pnpm test" }),
          onFail: {
            stage: "implement",
            command: ({ issueNum }, failure) =>
              RunIssueSession.create({
                issueNum,
                sessionType: "implement",
                failure,
              }),
          },
        },
        screenshots: {
          command: ({ issueNum }) =>
            RecordScreenshots.create({
              issueNum,
              sessionType: "screenshots",
              claude: { model: "sonnet" },
            }),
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
            CommitIssue.create({ issueNum, sessionType: "commit" }),
        },
        merge: {
          command: ({ issueNum, branch = "", worktree = "" }) =>
            MergeIssue.create({
              issueNum,
              command: sh`node ${join(root, "scripts/merge.ts")} ${branch} ${worktree}`,
            }),
          onFail: "commit",
        },
      },
    },
    {
      id: "plan-sketch-implement",
      name: "Plan, sketch, approve, implement",
      stages: {
        setup: {
          command: ({ issueNum }) =>
            RunProjectCommand.create({
              issueNum,
              command: "pnpm install && pnpm build",
            }),
        },
        plan: {
          command: ({ issueNum }) =>
            RunIssueSession.create({
              issueNum,
              sessionType: "plan",
              claude: { model: "fable" },
            }),
        },
        sketch: {
          command: ({ issueNum }) =>
            RunIssueSession.create({
              issueNum,
              sessionType: "sketch",
              claude: { model: "fable" },
            }),
        },
        approveSketch: {
          command: ({ issueNum }) =>
            RequestApproval.create({ issueNum, type: "sketch" }),
        },
        implement: {
          command: ({ issueNum }) =>
            RunIssueSession.create({
              issueNum,
              sessionType: "implementPlan",
              claude: { model: "opus" },
            }),
          retryable: false,
        },
        format: {
          command: ({ issueNum }) =>
            RunProjectCommand.create({ issueNum, command: "pnpm format" }),
        },
        lint: {
          command: ({ issueNum }) =>
            RunProjectCommand.create({ issueNum, command: "pnpm lint" }),
          onFail: {
            stage: "implement",
            command: ({ issueNum }, failure) =>
              RunIssueSession.create({
                issueNum,
                sessionType: "implement",
                failure,
              }),
          },
        },
        test: {
          command: ({ issueNum }) =>
            RunProjectCommand.create({ issueNum, command: "pnpm test" }),
          onFail: {
            stage: "implement",
            command: ({ issueNum }, failure) =>
              RunIssueSession.create({
                issueNum,
                sessionType: "implement",
                failure,
              }),
          },
        },
        screenshots: {
          command: ({ issueNum }) =>
            RecordScreenshots.create({
              issueNum,
              sessionType: "screenshots",
              claude: { model: "sonnet" },
            }),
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
            CommitIssue.create({ issueNum, sessionType: "commit" }),
        },
        merge: {
          command: ({ issueNum, branch = "", worktree = "" }) =>
            MergeIssue.create({
              issueNum,
              command: sh`node ${join(root, "scripts/merge.ts")} ${branch} ${worktree}`,
            }),
          onFail: "commit",
        },
      },
    },
    {
      id: "markdown",
      name: "Markdown",
      worktree: false,
      stages: {
        document: {
          command: ({ issueNum }) =>
            RunIssueSession.create({
              issueNum,
              sessionType: "markdown",
              claude: { model: "fable" },
            }),
        },
        read: {
          command: ({ issueNum }) =>
            RequestApproval.create({ issueNum, type: "markdown" }),
        },
      },
    },
  ],
};
