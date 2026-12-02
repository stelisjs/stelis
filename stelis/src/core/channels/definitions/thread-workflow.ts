import type { z } from "zod";
import type { CommandDef } from "../../eventsourcing/definitions/command.js";
import type {
  HandlerDef,
  ProcessManagerRecord,
} from "../../runs/definitions/reaction.js";
import { StartThreadWorkflow } from "../../system/commands/stelis-commands.js";
import {
  advanceThreadWorkflowHandler,
  startThreadWorkflowHandler,
  stopThreadWorkflowHandler,
} from "../handlers/thread-workflow-handlers.js";
import { threadWorkflowReactions } from "../process-managers/thread-workflow-reactions.js";
import type { BotDef } from "../../bots/definitions/bot.js";

/** What an app says about a workflow or a stage for its own UI; stelis passes it through as it is. */
export type ThreadWorkflowInfo = Readonly<Record<string, unknown>>;

export interface BotStageSpec {
  name: string;
  bot: BotDef;
  message: string;
  info?: ThreadWorkflowInfo;
}

export type StageSpec = BotStageSpec | CommandDef | ThreadWorkflowDef<any>;

export type ThreadWorkflowStage =
  | {
      kind: "bot";
      workflow: string;
      name: string;
      bot: BotDef;
      message: string;
      info?: ThreadWorkflowInfo;
    }
  | { kind: "command"; workflow: string; name: string; command: CommandDef };

type InputOf<Input> = Input extends z.ZodType
  ? z.input<Input>
  : Record<string, unknown>;

export interface StartThreadWorkflowOptions<Input> {
  channelId: string;
  threadId: string;
  input: InputOf<Input>;
  /** Nested workflows listed in this one, which run in place of every stage. */
  only?: readonly string[];
}

export interface ThreadWorkflowSpec<Input extends z.ZodType | undefined> {
  id: string;
  input?: Input;
  info?: ThreadWorkflowInfo;
  stages: readonly StageSpec[];
}

export interface ThreadWorkflowDef<Input extends z.ZodType | undefined> {
  readonly kind: "threadWorkflow";
  readonly id: string;
  readonly input?: Input;
  readonly info?: ThreadWorkflowInfo;
  readonly stages: readonly ThreadWorkflowStage[];
  /** The workflows listed directly in this one. */
  readonly nested: readonly ThreadWorkflowDef<any>[];
  /** The stages that run for `only`; throws for an id that is not in `nested`. */
  select(only?: readonly string[]): readonly ThreadWorkflowStage[];
  start(options: StartThreadWorkflowOptions<Input>): Promise<void>;
}

const isWorkflow = (stage: StageSpec): stage is ThreadWorkflowDef<any> =>
  "kind" in stage && stage.kind === "threadWorkflow";

const isBotStage = (stage: StageSpec): stage is BotStageSpec => "bot" in stage;

export function defineThreadWorkflow<
  Input extends z.ZodType | undefined = undefined,
>(spec: ThreadWorkflowSpec<Input>): ThreadWorkflowDef<Input> {
  const { id } = spec;
  if (spec.stages.length === 0) {
    throw new TypeError(`Thread workflow "${id}" has no stages.`);
  }
  const parts = spec.stages.map((stage) => ({
    nested: isWorkflow(stage) ? stage.id : undefined,
    stages: flatten(id, stage),
  }));
  const stages = parts.flatMap((part) => part.stages);
  const keys = new Set<string>();
  for (const { workflow, name } of stages) {
    const key = `${workflow}\u0000${name}`;
    if (keys.has(key)) {
      throw new TypeError(
        `Thread workflow "${id}" lists stage "${name}" of "${workflow}" twice.`,
      );
    }
    keys.add(key);
  }
  return {
    kind: "threadWorkflow",
    id,
    ...(spec.input === undefined ? {} : { input: spec.input }),
    ...(spec.info === undefined ? {} : { info: spec.info }),
    stages,
    nested: spec.stages.filter(isWorkflow),
    select(only) {
      if (only === undefined) {
        return stages;
      }
      const unknown = only.find(
        (each) => !parts.some(({ nested }) => nested === each),
      );
      if (unknown !== undefined) {
        throw new Error(
          `Thread workflow "${id}" lists no workflow "${unknown}".`,
        );
      }
      return parts
        .filter(({ nested }) => nested !== undefined && only.includes(nested))
        .flatMap((part) => part.stages);
    },
    async start({ channelId, threadId, input, only }) {
      await StartThreadWorkflow.call({
        channelId,
        threadId,
        workflow: id,
        input: input as Record<string, unknown>,
        ...(only === undefined ? {} : { only: [...only] }),
      });
    },
  };
}

function flatten(
  workflow: string,
  stage: StageSpec,
): readonly ThreadWorkflowStage[] {
  if (isWorkflow(stage)) {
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

export interface ThreadWorkflowDescription {
  id: string;
  info?: ThreadWorkflowInfo;
  stages: {
    workflow: string;
    stage: string;
    bot?: string;
    info?: ThreadWorkflowInfo;
  }[];
  nested: ThreadWorkflowDescription[];
}

/** The workflow, its stages and its nested workflows as plain data, with the `info` each was given. */
export function describeThreadWorkflow(
  workflow: ThreadWorkflowDef<any>,
): ThreadWorkflowDescription {
  return {
    id: workflow.id,
    ...(workflow.info === undefined ? {} : { info: workflow.info }),
    stages: workflow.stages.map((stage) => ({
      workflow: stage.workflow,
      stage: stage.name,
      ...(stage.kind === "bot" ? { bot: stage.bot.id } : {}),
      ...(stage.kind === "bot" && stage.info !== undefined
        ? { info: stage.info }
        : {}),
    })),
    nested: workflow.nested.map(describeThreadWorkflow),
  };
}

export function threadWorkflowsById(
  workflows: readonly ThreadWorkflowDef<any>[],
): ReadonlyMap<string, ThreadWorkflowDef<any>> {
  const byId = new Map<string, ThreadWorkflowDef<any>>();
  const add = (workflow: ThreadWorkflowDef<any>) => {
    const other = byId.get(workflow.id);
    if (other === workflow) {
      return;
    }
    if (other !== undefined) {
      throw new TypeError(`Two thread workflows have the id "${workflow.id}".`);
    }
    byId.set(workflow.id, workflow);
    workflow.nested.forEach(add);
  };
  workflows.forEach(add);
  return byId;
}

/** The handlers and process managers that run `workflows`, to spread into the config. */
export function threadWorkflows(workflows: readonly ThreadWorkflowDef<any>[]): {
  handlers: readonly HandlerDef[];
  processManagers: ProcessManagerRecord;
} {
  const byId = threadWorkflowsById(workflows);
  const commands = new Set(
    [...byId.values()].flatMap(({ stages }) =>
      stages.flatMap((stage) =>
        stage.kind === "command" ? [stage.command.name] : [],
      ),
    ),
  );
  return {
    handlers: [
      startThreadWorkflowHandler(byId),
      stopThreadWorkflowHandler(),
      advanceThreadWorkflowHandler(byId),
    ],
    processManagers: threadWorkflowReactions(commands),
  };
}
