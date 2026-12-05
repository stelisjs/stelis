import type { z } from "zod";
import type { CommandDef } from "../../eventsourcing/definitions/command.js";
import {
  defineHandler,
  type HandlerDef,
  type ProcessManagerRecord,
  type QueryHandlerDef,
} from "../../runs/definitions/reaction.js";
import {
  ListWorkflows,
  RunStageSession,
  StartWorkflow,
} from "../../system/commands/stelis-commands.js";
import {
  advanceWorkflowHandler,
  answerStageHandler,
  finishStageHandler,
  runStageSessionHandler,
  startWorkflowHandler,
  stopWorkflowHandler,
} from "../handlers/workflow-handlers.js";
import { workflowReactions } from "../process-managers/workflow-reactions.js";
import type { BotDef } from "../../bots/definitions/bot.js";
import type { WorkflowDescription } from "../../system/events/stelis-events.js";

export type { WorkflowDescription };
export { workflowName } from "./workflow-name.js";

/** What an app says about a workflow, a part or a stage for a UI; the chat labels a workflow and a part with its `name`, and the rest passes through as it is. */
export type WorkflowInfo = Readonly<
  Record<string, unknown> & { name?: string }
>;

export interface BotStageSpec {
  name: string;
  bot: BotDef;
  /** What the bot is asked to do, which its session starts with. */
  message: string;
  info?: WorkflowInfo;
}

export type StageSpec = BotStageSpec | CommandDef;

export interface PartSpec {
  id: string;
  info?: WorkflowInfo;
  stages: readonly StageSpec[];
}

export type WorkflowStage =
  | {
      kind: "bot";
      part: string;
      name: string;
      bot: BotDef;
      message: string;
      info?: WorkflowInfo;
    }
  | { kind: "command"; part: string; name: string; command: CommandDef };

export interface WorkflowPart {
  readonly id: string;
  readonly info?: WorkflowInfo;
  readonly stages: readonly WorkflowStage[];
}

type InputOf<Input> = Input extends z.ZodType
  ? z.input<Input>
  : Record<string, unknown>;

export interface StartWorkflowOptions<Input> {
  /** What the run is for, such as a job; one key has one run at a time, and its next run takes over what the last one finished. Without it, the run's id. */
  key?: string;
  /** What the run is called. Without it, the workflow's name. */
  title?: string;
  /** The directory the run's bot stages work in. */
  cwd?: string;
  input: InputOf<Input>;
  /** The stage the run starts at, once every stage before it has succeeded for this key. Without it, the first stage. */
  from?: { part: string; stage: string };
}

export interface StartedWorkflow {
  workflowRunId: string;
}

export interface WorkflowSpec<Input extends z.ZodType | undefined> {
  id: string;
  input?: Input;
  info?: WorkflowInfo;
  /** The bot told, in its direct message, about a stage that fails or whose session asks something. */
  supervisor?: BotDef;
  parts: readonly PartSpec[];
}

export interface WorkflowDef<Input extends z.ZodType | undefined> {
  readonly kind: "workflow";
  readonly id: string;
  readonly input?: Input;
  readonly info?: WorkflowInfo;
  readonly supervisor?: BotDef;
  readonly parts: readonly WorkflowPart[];
  /** The stages of every part, in the order they run. */
  readonly stages: readonly WorkflowStage[];
  start(options: StartWorkflowOptions<Input>): Promise<StartedWorkflow>;
}

export const isWorkflowDef = (value: unknown): value is WorkflowDef<any> =>
  typeof value === "object" &&
  value !== null &&
  (value as { kind?: unknown }).kind === "workflow";

export function defineWorkflow<Input extends z.ZodType | undefined = undefined>(
  spec: WorkflowSpec<Input>,
): WorkflowDef<Input> {
  const { id } = spec;
  if (spec.parts.length === 0) {
    throw new TypeError(`Workflow "${id}" has no parts.`);
  }
  const parts = spec.parts.map((part) => partOf(id, part));
  const ids = new Set<string>();
  for (const part of parts) {
    if (ids.has(part.id)) {
      throw new TypeError(`Workflow "${id}" lists part "${part.id}" twice.`);
    }
    ids.add(part.id);
  }
  const stages = parts.flatMap((part) => part.stages);
  return {
    kind: "workflow",
    id,
    ...(spec.input === undefined ? {} : { input: spec.input }),
    ...(spec.info === undefined ? {} : { info: spec.info }),
    ...(spec.supervisor === undefined ? {} : { supervisor: spec.supervisor }),
    parts,
    stages,
    async start({ key, title, cwd, input, from }) {
      return await StartWorkflow.call({
        ...(key === undefined ? {} : { key }),
        ...(title === undefined ? {} : { title }),
        ...(cwd === undefined ? {} : { cwd }),
        workflow: id,
        input: input as Record<string, unknown>,
        ...(from === undefined ? {} : { from }),
      });
    },
  };
}

function partOf(workflow: string, spec: PartSpec): WorkflowPart {
  const { id, info } = spec;
  if (spec.stages.length === 0) {
    throw new TypeError(
      `Part "${id}" of workflow "${workflow}" has no stages.`,
    );
  }
  const stages = spec.stages.map((stage) => stageOf(id, stage));
  const names = new Set<string>();
  for (const { name } of stages) {
    if (names.has(name)) {
      throw new TypeError(
        `Part "${id}" of workflow "${workflow}" lists stage "${name}" twice.`,
      );
    }
    names.add(name);
  }
  return {
    id,
    ...(info === undefined ? {} : { info }),
    stages,
  };
}

function stageOf(part: string, stage: StageSpec): WorkflowStage {
  if ("bot" in stage) {
    const { name, bot, message, info } = stage;
    return {
      kind: "bot",
      part,
      name,
      bot,
      message,
      ...(info === undefined ? {} : { info }),
    };
  }
  return { kind: "command", part, name: stage.name, command: stage };
}

const refusesEmptyInput = (workflow: WorkflowDef<any>): boolean =>
  [
    workflow.input as z.ZodType | undefined,
    ...workflow.stages.map((stage) =>
      stage.kind === "command" ? stage.command.schema : undefined,
    ),
  ].some((schema) => schema !== undefined && !schema.safeParse({}).success);

export function describeWorkflow(
  workflow: WorkflowDef<any>,
): WorkflowDescription {
  return {
    id: workflow.id,
    ...(workflow.info === undefined ? {} : { info: workflow.info }),
    ...(refusesEmptyInput(workflow) ? { needsInput: true as const } : {}),
    ...(workflow.supervisor === undefined
      ? {}
      : { supervisor: workflow.supervisor.id }),
    parts: workflow.parts.map(({ id, info, stages }) => ({
      id,
      ...(info === undefined ? {} : { info }),
      stages: stages.map((stage) => ({
        stage: stage.name,
        ...(stage.kind === "bot" ? { bot: stage.bot.id } : {}),
        ...(stage.kind === "bot" && stage.info !== undefined
          ? { info: stage.info }
          : {}),
      })),
    })),
  };
}

export const workflowBots = (workflow: WorkflowDef<any>): BotDef[] => [
  ...new Map(
    workflow.stages.flatMap((stage) =>
      stage.kind === "bot" ? [[stage.bot.id, stage.bot] as const] : [],
    ),
  ).values(),
];

export function workflowHandlers({
  workflows,
}: {
  workflows: readonly WorkflowDef<any>[];
}): {
  handlers: readonly (HandlerDef | QueryHandlerDef)[];
  processManagers: ProcessManagerRecord;
} {
  const commands = new Set([
    RunStageSession.name,
    ...workflows.flatMap(({ stages }) =>
      stages.flatMap((stage) =>
        stage.kind === "command" ? [stage.command.name] : [],
      ),
    ),
  ]);
  return {
    handlers: [
      startWorkflowHandler(workflows),
      stopWorkflowHandler(),
      advanceWorkflowHandler(workflows),
      runStageSessionHandler(workflows),
      finishStageHandler(),
      answerStageHandler(),
      defineHandler({
        trigger: ListWorkflows,
        handler: async () => ({ workflows: workflows.map(describeWorkflow) }),
      }),
    ],
    processManagers: workflowReactions(commands),
  };
}
