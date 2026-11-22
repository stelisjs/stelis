import type {
  CommitIssue,
  MergeIssue,
  RecordScreenshots,
  RequestApproval,
  RunIssueSession,
  RunProjectCommand,
} from "./commands/commands.ts";
import type { PendingCommand } from "stelisjs/events";
import {
  ClaudeOptions,
  isAgentOrApproval,
  type StageFailure,
  type StageRuns,
  type Workflow,
} from "./events/schema.ts";
import { workshop } from "./project.config.ts";
import type { IssueCard } from "./projections/issueProjection.ts";
import { stageSession } from "./projections/issuesSelectors.ts";

type Sent<Def extends { create: (payload: never) => { payload: unknown } }> =
  ReturnType<Def["create"]>["payload"];

export type StageCommand = PendingCommand<
  | Sent<typeof RunProjectCommand>
  | Sent<typeof RunIssueSession>
  | Sent<typeof CommitIssue>
  | Sent<typeof RecordScreenshots>
  | Sent<typeof RequestApproval>
  | Sent<typeof MergeIssue>,
  StageRuns
>;

export interface StageConfig {
  command: (issue: IssueCard) => StageCommand;
  retryable?: boolean;
  onSuccess?: string;
  onFail?:
    | string
    | {
        stage: string;
        command: (issue: IssueCard, failure: StageFailure) => StageCommand;
      };
}

export interface WorkflowConfig {
  id: string;
  name: string;
  worktree?: false;
  stages: Record<string, StageConfig>;
}

const SAMPLE: IssueCard = {
  issueNum: 1,
  createdAt: "",
  modifiedAt: "",
  status: "new",
  title: "",
  steps: [],
  turns: [],
};

export function sessionTypesOf(config: WorkflowConfig): string[] {
  return Object.entries(config.stages).flatMap(
    ([name, { command, onFail }]) => {
      const commands = [
        command(SAMPLE),
        typeof onFail === "object"
          ? onFail.command(SAMPLE, { stage: name, output: "" })
          : undefined,
      ];
      return commands.flatMap((sent) => {
        const type =
          sent && "sessionType" in sent.payload
            ? sent.payload.sessionType
            : undefined;
        return type === undefined ? [] : [type];
      });
    },
  );
}

export function outlineOf(config: WorkflowConfig): Workflow {
  const names = Object.keys(config.stages);
  const known = (name: string | undefined, from: string) => {
    if (name !== undefined && !names.includes(name)) {
      throw new Error(
        `${config.name}: ${from} names ${name}, which is not a stage.`,
      );
    }
    return name;
  };
  const stages = Object.entries(config.stages).map(([name, stage], at) => {
    const { type, payload } = stage.command(SAMPLE);
    const onFail =
      typeof stage.onFail === "object" ? stage.onFail.stage : stage.onFail;
    return {
      name,
      runs: type,
      approval: "type" in payload ? payload.type : undefined,
      preview: "preview" in payload ? payload.preview : undefined,
      claude:
        "claude" in payload
          ? ClaudeOptions.parse(payload.claude ?? {})
          : undefined,
      retryable: stage.retryable,
      onSuccess: known(stage.onSuccess, name) ?? names[at + 1],
      onFail: known(onFail, name),
    };
  });
  const needsWorktree = stages.find((stage) => !isAgentOrApproval(stage));
  if (config.worktree === false && needsWorktree) {
    throw new Error(`${config.name}: ${needsWorktree.name} needs a worktree.`);
  }
  return {
    id: config.id,
    name: config.name,
    worktree: config.worktree,
    stages,
  };
}

function configOf(issue: IssueCard, name: string): StageConfig {
  const id = issue.workflow?.id;
  const stage = workshop.workflows.find((workflow) => workflow.id === id)
    ?.stages[name];
  if (!stage) {
    throw new Error(
      `The workflow ${id} in project.config.ts has no stage ${name}.`,
    );
  }
  return stage;
}

function inStage(
  issue: IssueCard,
  command: StageCommand,
  stage: string,
  session?: "new",
): StageCommand {
  const resumed = session === "new" ? undefined : stageSession(issue, stage);
  if (command.type !== "RunIssueSession" || !resumed?.sessionId) {
    return { ...command, payload: { ...command.payload, stage } };
  }
  const { stepId, sessionId } = resumed;
  return {
    ...command,
    payload: { ...command.payload, stage, session: { stepId, sessionId } },
  };
}

export function commandForStage(
  issue: IssueCard,
  name: string | undefined,
  session?: "new",
): StageCommand | undefined {
  if (name === undefined) {
    return undefined;
  }
  return inStage(issue, configOf(issue, name).command(issue), name, session);
}

export function commandAfterFailure(
  issue: IssueCard,
  failure: StageFailure,
): StageCommand | undefined {
  const { onFail } = configOf(issue, failure.stage);
  if (typeof onFail === "object") {
    return inStage(issue, onFail.command(issue, failure), onFail.stage);
  }
  return commandForStage(issue, onFail);
}
