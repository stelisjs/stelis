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

/** What an app says about a workflow or a stage for a UI; the chat labels a workflow with its `name`, and the rest passes through as it is. */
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

export type StageSpec = BotStageSpec | CommandDef | WorkflowDef<any>;

export type WorkflowStage =
  | {
      kind: "bot";
      workflow: string;
      name: string;
      bot: BotDef;
      message: string;
      info?: WorkflowInfo;
    }
  | { kind: "command"; workflow: string; name: string; command: CommandDef };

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
  /** The nested workflows to run, beside the stages listed directly in this one. */
  only?: readonly string[];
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
  stages: readonly StageSpec[];
}

export interface WorkflowDef<Input extends z.ZodType | undefined> {
  readonly kind: "workflow";
  readonly id: string;
  readonly input?: Input;
  readonly info?: WorkflowInfo;
  readonly supervisor?: BotDef;
  readonly stages: readonly WorkflowStage[];
  /** The workflows listed directly in this one. */
  readonly nested: readonly WorkflowDef<any>[];
  /** The stages that run for `only`, which keeps the stages listed directly; throws for an id that is not in `nested`. */
  select(only?: readonly string[]): readonly WorkflowStage[];
  start(options: StartWorkflowOptions<Input>): Promise<StartedWorkflow>;
}

export const isWorkflowDef = (value: unknown): value is WorkflowDef<any> =>
  typeof value === "object" &&
  value !== null &&
  (value as { kind?: unknown }).kind === "workflow";

const isBotStage = (stage: StageSpec): stage is BotStageSpec => "bot" in stage;

export function defineWorkflow<Input extends z.ZodType | undefined = undefined>(
  spec: WorkflowSpec<Input>,
): WorkflowDef<Input> {
  const { id } = spec;
  if (spec.stages.length === 0) {
    throw new TypeError(`Workflow "${id}" has no stages.`);
  }
  const parts = spec.stages.map((stage) => ({
    nested: isWorkflowDef(stage) ? stage.id : undefined,
    stages: flatten(id, stage),
  }));
  const stages = parts.flatMap((part) => part.stages);
  const keys = new Set<string>();
  for (const { workflow, name } of stages) {
    const key = `${workflow}\u0000${name}`;
    if (keys.has(key)) {
      throw new TypeError(
        `Workflow "${id}" lists stage "${name}" of "${workflow}" twice.`,
      );
    }
    keys.add(key);
  }
  return {
    kind: "workflow",
    id,
    ...(spec.input === undefined ? {} : { input: spec.input }),
    ...(spec.info === undefined ? {} : { info: spec.info }),
    ...(spec.supervisor === undefined ? {} : { supervisor: spec.supervisor }),
    stages,
    nested: spec.stages.filter(isWorkflowDef),
    select(only) {
      if (only === undefined) {
        return stages;
      }
      const unknown = only.find(
        (each) => !parts.some(({ nested }) => nested === each),
      );
      if (unknown !== undefined) {
        throw new Error(`Workflow "${id}" lists no workflow "${unknown}".`);
      }
      return parts
        .filter(({ nested }) => nested === undefined || only.includes(nested))
        .flatMap((part) => part.stages);
    },
    async start({ key, title, cwd, input, only }) {
      return await StartWorkflow.call({
        ...(key === undefined ? {} : { key }),
        ...(title === undefined ? {} : { title }),
        ...(cwd === undefined ? {} : { cwd }),
        workflow: id,
        input: input as Record<string, unknown>,
        ...(only === undefined ? {} : { only: [...only] }),
      });
    },
  };
}

function flatten(workflow: string, stage: StageSpec): readonly WorkflowStage[] {
  if (isWorkflowDef(stage)) {
    return stage.stages;
  }
  if (isBotStage(stage)) {
    const { name, bot, message, info } = stage;
    return [
      {
        kind: "bot",
        workflow,
        name,
        bot,
        message,
        ...(info === undefined ? {} : { info }),
      },
    ];
  }
  return [{ kind: "command", workflow, name: stage.name, command: stage }];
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
    stages: workflow.stages.map((stage) => ({
      workflow: stage.workflow,
      stage: stage.name,
      ...(stage.kind === "bot" ? { bot: stage.bot.id } : {}),
      ...(stage.kind === "bot" && stage.info !== undefined
        ? { info: stage.info }
        : {}),
    })),
    nested: workflow.nested.map(describeWorkflow),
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
