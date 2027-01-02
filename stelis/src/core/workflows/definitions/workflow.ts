import { z } from "zod";
import {
  isCommandDef,
  type CommandDef,
} from "../../eventsourcing/definitions/command.js";
import {
  defineHandler,
  type HandlerDef,
  type ProcessManagerRecord,
  type QueryHandlerDef,
} from "../../runs/definitions/reaction.js";
import {
  ListWorkflows,
  StartWorkflow,
} from "../../system/commands/stelis-commands.js";
import {
  advanceWorkflowHandler,
  answerStageHandler,
  finishStageHandler,
  skipStageHandler,
  startWorkflowHandler,
  stopWorkflowHandler,
} from "../handlers/workflow-handlers.js";
import { workflowReactions } from "../process-managers/workflow-reactions.js";
import { isSessionStage, type StageReport } from "../projections/workflows.js";
import type { WorkflowDescription } from "../../system/events/stelis-events.js";

export type { WorkflowDescription };
export { workflowName } from "./workflow-name.js";

/** What an app says about a workflow, a part or a stage for a UI; the chat labels a workflow and a part with its `name`, and what it does not read passes through as it is. */
export type WorkflowInfo = Readonly<
  Record<string, unknown> & {
    name?: string;
    /** On a part: the step that the chat shows it under, together with the other parts that name the same one. */
    step?: string;
    /** On a part: the id of the bot that works on it. */
    bot?: string;
    /** On a part: the program its bot runs in, such as `Claude Code`, and the settings it has there. */
    harness?: string;
    uses?: string;
  }
>;

type DeepReadonly<T> = T extends (...args: never[]) => unknown
  ? T
  : T extends object
    ? { readonly [K in keyof T]: DeepReadonly<T[K]> }
    : T;

export interface StageContext {
  /** What the stages of the parts that the stage's part requires said when they were done, in the order those parts are required in. */
  reports: readonly StageReport[];
}

/** What a stage sends its command with: an object, or a function that returns one. The function is also called when the run starts, without reports, to check the input. */
export type StagePayload<
  Input = Record<string, unknown>,
  Command extends CommandDef = CommandDef,
> =
  unknown extends z.input<Command["schema"]>
    ? object | ((input: Input, context: StageContext) => object)
    :
        | DeepReadonly<z.input<Command["schema"]>>
        | ((
            input: Input,
            context: StageContext,
          ) => DeepReadonly<z.input<Command["schema"]>>);

export interface SentStageSpec<
  Input = Record<string, unknown>,
  Command extends CommandDef = CommandDef,
> {
  name: string;
  command: Command;
  payload: StagePayload<Input, Command>;
  info?: WorkflowInfo;
}

/** A command the workflow sends with the run's input, or a command with the payload it is sent with. */
export type StageSpec<Input = Record<string, unknown>> =
  | CommandDef
  | SentStageSpec<Input>;

export interface PartSpec<Input = Record<string, unknown>> {
  id: string;
  info?: WorkflowInfo;
  /** The parts that are done before this one starts. Without it, the part listed before this one. */
  requires?: readonly string[];
  stages: readonly StageSpec<Input>[];
}

export interface WorkflowStage {
  readonly part: string;
  readonly name: string;
  readonly command: CommandDef;
  /** Without it, the command is sent with the run's input. */
  readonly payload?: StagePayload;
  readonly info?: WorkflowInfo;
}

export interface WorkflowPart {
  readonly id: string;
  readonly info?: WorkflowInfo;
  readonly requires: readonly string[];
  readonly stages: readonly WorkflowStage[];
}

type InputOf<Input> = Input extends z.ZodType
  ? z.input<Input>
  : Record<string, unknown>;

type CheckedStage<Stage, Input> = Stage extends {
  command: infer Command extends CommandDef;
}
  ? Omit<Stage, "payload"> & { payload: StagePayload<Input, Command> }
  : Stage;

type CheckedParts<Parts, Input> = {
  readonly [At in keyof Parts]: Parts[At] extends {
    stages: infer Stages extends readonly unknown[];
  }
    ? Omit<Parts[At], "stages"> & {
        stages: {
          readonly [Each in keyof Stages]: CheckedStage<Stages[Each], Input>;
        };
      }
    : Parts[At];
};

export interface StartWorkflowOptions<Input> {
  /** What the run is for, such as a job; one key has one run at a time, and its next run takes over what the last one finished. Without it, the run's id. */
  key?: string;
  /** What the run is called. Without it, the workflow's name. */
  title?: string;
  /** The directory the run's stage sessions work in. */
  cwd?: string;
  input: InputOf<Input>;
  /** The stage the run starts at, once the parts its part requires are done and every stage before it in its part has succeeded for this key. Without it, every part from its first stage. */
  from?: { part: string; stage: string };
}

export interface StartedWorkflow {
  workflowRunId: string;
}

export interface WorkflowSpec<
  Input extends z.ZodType | undefined,
  Parts extends readonly PartSpec<InputOf<Input>>[] = readonly PartSpec<
    InputOf<Input>
  >[],
> {
  id: string;
  input?: Input;
  info?: WorkflowInfo;
  /** The id of the bot told, in its direct message, about a stage that fails or whose session asks something. */
  supervisor?: string;
  parts: Parts & NoInfer<CheckedParts<Parts, InputOf<Input>>>;
}

export interface WorkflowDef<Input extends z.ZodType | undefined> {
  readonly kind: "workflow";
  readonly id: string;
  readonly input?: Input;
  readonly info?: WorkflowInfo;
  readonly supervisor?: string;
  readonly parts: readonly WorkflowPart[];
  /** The stages of every part, in the listed order. */
  readonly stages: readonly WorkflowStage[];
  start(options: StartWorkflowOptions<Input>): Promise<StartedWorkflow>;
}

export const isWorkflowDef = (value: unknown): value is WorkflowDef<any> =>
  typeof value === "object" &&
  value !== null &&
  (value as { kind?: unknown }).kind === "workflow";

export function defineWorkflow<
  Input extends z.ZodType | undefined = undefined,
  const Parts extends readonly PartSpec<InputOf<Input>>[] = readonly PartSpec<
    InputOf<Input>
  >[],
>(spec: WorkflowSpec<Input, Parts>): WorkflowDef<Input> {
  const { id } = spec;
  const specs: readonly PartSpec<any>[] = spec.parts;
  if (specs.length === 0) {
    throw new TypeError(`Workflow "${id}" has no parts.`);
  }
  const parts = specs.map((part, at) => partOf(id, part, specs[at - 1]?.id));
  const ids = new Set<string>();
  for (const part of parts) {
    if (ids.has(part.id)) {
      throw new TypeError(`Workflow "${id}" lists part "${part.id}" twice.`);
    }
    ids.add(part.id);
  }
  refuseBrokenRequires(id, parts);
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

function partOf(
  workflow: string,
  spec: PartSpec<any>,
  before: string | undefined,
): WorkflowPart {
  const { id, info } = spec;
  if (spec.stages.length === 0) {
    throw new TypeError(
      `Part "${id}" of workflow "${workflow}" has no stages.`,
    );
  }
  const stages = spec.stages.map((stage) => stageOf(workflow, id, stage));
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
    requires: spec.requires ?? (before === undefined ? [] : [before]),
    stages,
  };
}

export function requiredBy(
  parts: readonly Pick<WorkflowPart, "id" | "requires">[],
  part: string,
): ReadonlySet<string> {
  const found = new Set<string>();
  const visit = (id: string) => {
    for (const required of parts.find((each) => each.id === id)?.requires ??
      []) {
      if (!found.has(required)) {
        found.add(required);
        visit(required);
      }
    }
  };
  visit(part);
  return found;
}

function refuseBrokenRequires(
  workflow: string,
  parts: readonly WorkflowPart[],
): void {
  for (const { id, requires } of parts) {
    for (const required of requires) {
      if (required === id) {
        throw new TypeError(
          `Part "${id}" of workflow "${workflow}" requires itself.`,
        );
      }
      if (!parts.some((each) => each.id === required)) {
        throw new TypeError(
          `Part "${id}" of workflow "${workflow}" requires the unknown part "${required}".`,
        );
      }
    }
  }
  for (const { id } of parts) {
    if (requiredBy(parts, id).has(id)) {
      throw new TypeError(
        `Part "${id}" of workflow "${workflow}" requires itself through other parts.`,
      );
    }
  }
}

function stageOf(
  workflow: string,
  part: string,
  stage: StageSpec<any>,
): WorkflowStage {
  if (isCommandDef(stage)) {
    return { part, name: stage.name, command: stage };
  }
  const { name, command, payload, info } = stage;
  if (typeof payload !== "function") {
    const parsed = command.schema.safeParse(payload);
    if (!parsed.success) {
      throw new TypeError(
        `Stage "${name}" of part "${part}" of workflow "${workflow}" refuses its payload:\n${z.prettifyError(parsed.error)}`,
      );
    }
    if (
      isSessionStage(command.name) &&
      (payload as { prompt?: unknown }).prompt === undefined
    ) {
      throw new TypeError(
        `Stage "${name}" of workflow "${workflow}" has no prompt.`,
      );
    }
  }
  return {
    part,
    name,
    command,
    payload: payload as StagePayload,
    ...(info === undefined ? {} : { info }),
  };
}

const refusesEmptyInput = (workflow: WorkflowDef<any>): boolean =>
  [
    workflow.input as z.ZodType | undefined,
    ...workflow.stages.map((stage) =>
      stage.payload === undefined ? stage.command.schema : undefined,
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
      : { supervisor: workflow.supervisor }),
    parts: workflow.parts.map(({ id, info, requires, stages }) => ({
      id,
      ...(info === undefined ? {} : { info }),
      requires: [...requires],
      stages: stages.map(({ name, command, info }) => ({
        stage: name,
        command: command.name,
        ...(info === undefined ? {} : { info }),
      })),
    })),
  };
}

export function workflowHandlers({
  workflows,
}: {
  workflows: readonly WorkflowDef<any>[];
}): {
  handlers: readonly (HandlerDef | QueryHandlerDef)[];
  processManagers: ProcessManagerRecord;
} {
  const commands = new Set(
    workflows.flatMap(({ stages }) =>
      stages.map(({ command }) => command.name),
    ),
  );
  return {
    handlers: [
      startWorkflowHandler(workflows),
      stopWorkflowHandler(),
      advanceWorkflowHandler(workflows),
      finishStageHandler(),
      answerStageHandler(),
      skipStageHandler(),
    ],
    processManagers: workflowReactions(commands),
  };
}

export function listWorkflowsHandler(
  workflows: readonly WorkflowDef<any>[],
): QueryHandlerDef {
  return defineHandler({
    trigger: ListWorkflows,
    handler: async () => ({ workflows: workflows.map(describeWorkflow) }),
  });
}
