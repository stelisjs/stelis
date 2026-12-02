import { z } from "zod";
import type { Envelope } from "../../eventsourcing/definitions/event.js";
import {
  defineHandler,
  type HandlerContext,
  type HandlerDef,
} from "../../runs/definitions/reaction.js";
import {
  AdvanceThreadWorkflow,
  PostSystemMessage,
  StartThreadWorkflow,
  StopChannel,
  StopThreadWorkflow,
} from "../../system/commands/stelis-commands.js";
import {
  ThreadStageEnded,
  ThreadStageStarted,
  ThreadWorkflowEnded,
  ThreadWorkflowStarted,
  type ThreadStageMessage,
  type ThreadStageStatus,
} from "../../system/events/stelis-events.js";
import type {
  ThreadWorkflowDef,
  ThreadWorkflowStage,
} from "../definitions/thread-workflow.js";
import {
  currentThreadStep,
  threadWorkflowAtStep,
  threadWorkflowProjection,
  type ThreadStep,
  type ThreadWorkflowRun,
} from "../projections/thread-workflows.js";

type Workflows = ReadonlyMap<string, ThreadWorkflowDef<any>>;

const stageLabel = (stage: string): string =>
  stage.replace(
    /([a-z])([A-Z])/g,
    (_, end: string, start: string) => `${end} ${start.toLowerCase()}`,
  );

function workflowOf(workflows: Workflows, id: string): ThreadWorkflowDef<any> {
  const workflow = workflows.get(id);
  if (workflow === undefined) {
    throw new Error(`There is no thread workflow "${id}".`);
  }
  return workflow;
}

export function startThreadWorkflowHandler(workflows: Workflows): HandlerDef {
  return defineHandler({
    trigger: StartThreadWorkflow,
    handler: async ({ payload }, ctx) => {
      const { channelId, threadId, only } = payload;
      const workflow = workflowOf(workflows, payload.workflow);
      const stages = workflow.select(only);
      const state = await ctx.getState(threadWorkflowProjection);
      const running = state[threadId];
      if (running?.status === "running") {
        throw new Error(
          `Thread ${threadId} is still running "${running.workflow}".`,
        );
      }
      const input = inputOf(workflow, payload.input);
      for (const stage of stages) {
        if (stage.kind !== "command") {
          continue;
        }
        const parsed = stage.command.schema.safeParse(input);
        if (!parsed.success) {
          throw new Error(
            `Stage "${stage.name}" refuses the input:\n${z.prettifyError(parsed.error)}`,
          );
        }
      }
      await ctx.emit(
        ThreadWorkflowStarted.create({
          channelId,
          threadId,
          workflow: workflow.id,
          stages: stages.map(({ workflow, name, ...stage }) => ({
            workflow,
            stage: name,
            ...(stage.kind === "bot" ? { bot: stage.bot.id } : {}),
          })),
          input,
        }),
      );
    },
  });
}

function inputOf(
  workflow: ThreadWorkflowDef<any>,
  input: Record<string, unknown>,
): Record<string, unknown> {
  if (workflow.input === undefined) {
    return input;
  }
  const parsed = (workflow.input as z.ZodType).safeParse(input);
  if (!parsed.success) {
    throw new Error(
      `Thread workflow "${workflow.id}" refuses the input:\n${z.prettifyError(parsed.error)}`,
    );
  }
  return parsed.data as Record<string, unknown>;
}

export function stopThreadWorkflowHandler(): HandlerDef {
  return defineHandler({
    trigger: StopThreadWorkflow,
    handler: async ({ payload: { threadId } }) =>
      await AdvanceThreadWorkflow.call({ cause: "stop", threadId }),
  });
}

type Advance = z.infer<typeof AdvanceThreadWorkflow.schema>;

interface Ending {
  status: ThreadStageStatus;
  reason?: string;
  messageId?: string;
  stopped?: true;
}

export function advanceThreadWorkflowHandler(workflows: Workflows): HandlerDef {
  return defineHandler({
    trigger: AdvanceThreadWorkflow,
    handler: async ({ payload }, ctx) => {
      const state = await ctx.getState(threadWorkflowProjection);
      const run =
        payload.cause === "command"
          ? threadWorkflowAtStep(state, payload.commandId)
          : state[payload.threadId];
      if (run?.status !== "running") {
        return { stopped: false };
      }
      const stages = workflowOf(workflows, run.workflow).stages;
      const advance = new ThreadAdvance(ctx, run, stages);
      if (payload.cause === "stop") {
        await advance.stop(currentThreadStep(run));
        return { stopped: true };
      }
      if (payload.cause === "started") {
        if (run.steps.length === 0) {
          await advance.next();
        }
        return { stopped: false };
      }
      const step = currentThreadStep(run);
      const ending = step === undefined ? undefined : endingOf(step, payload);
      if (step === undefined || ending === undefined) {
        return { stopped: false };
      }
      await advance.end(step, ending);
      return { stopped: false };
    },
  });
}

function endingOf(step: ThreadStep, payload: Advance): Ending | undefined {
  if (step.status !== "running") {
    return undefined;
  }
  if (payload.cause === "command") {
    const { commandId, status, reason } = payload;
    return step.bot === undefined && step.stepId === commandId
      ? { status, ...(reason === undefined ? {} : { reason }) }
      : undefined;
  }
  if (payload.cause === "message") {
    return step.bot === payload.authorId
      ? { status: "succeeded", messageId: payload.messageId }
      : undefined;
  }
  if (payload.cause === "session") {
    const { runId, reason, stopped } = payload;
    return step.bot !== undefined && step.runId === runId
      ? { status: "failed", reason, ...(stopped ? { stopped } : {}) }
      : undefined;
  }
  return undefined;
}

class ThreadAdvance {
  readonly #ctx: HandlerContext;
  readonly #run: ThreadWorkflowRun;
  readonly #stages: readonly ThreadWorkflowStage[];

  constructor(
    ctx: HandlerContext,
    run: ThreadWorkflowRun,
    stages: readonly ThreadWorkflowStage[],
  ) {
    this.#ctx = ctx;
    this.#run = run;
    this.#stages = stages;
  }

  get #thread() {
    const { channelId, threadId } = this.#run;
    return { channelId, threadId };
  }

  async end(step: ThreadStep, ending: Ending): Promise<void> {
    const { workflow, stage, stepId } = step;
    await this.#ctx.emit(
      ThreadStageEnded.create({
        ...this.#thread,
        workflow,
        stage,
        stepId,
        ...ending,
      }),
    );
    const { status, stopped, reason } = ending;
    if (step.bot === undefined || status === "failed") {
      await this.#post(`${stageLabel(stage)} ${stopped ? "stopped" : status}`, {
        workflow,
        stage,
        stepId,
        status,
        ...(stopped ? { stopped } : {}),
        ...(reason === undefined ? {} : { reason }),
      });
    }
    if (status === "failed") {
      await this.#finish("failed", stopped);
      return;
    }
    await this.next();
  }

  async stop(step: ThreadStep | undefined): Promise<void> {
    const running = step?.status === "running" ? step : undefined;
    if (running !== undefined) {
      const { workflow, stage, stepId } = running;
      await this.#ctx.emit(
        ThreadStageEnded.create({
          ...this.#thread,
          workflow,
          stage,
          stepId,
          status: "failed",
          stopped: true,
          reason: "The workflow was stopped.",
        }),
      );
      await this.#post(`${stageLabel(stage)} stopped`, {
        workflow,
        stage,
        stepId,
        status: "failed",
        stopped: true,
      });
    }
    await this.#finish("failed", true);
    if (running?.bot !== undefined) {
      await StopChannel.call(this.#thread);
    } else if (running?.runId !== undefined) {
      await this.#ctx.kill(running.runId);
    }
  }

  async next(): Promise<void> {
    const next = this.#run.stages[this.#run.steps.length];
    if (next === undefined) {
      await this.#finish("succeeded");
      return;
    }
    const stage = this.#stages.find(
      ({ workflow, name }) => workflow === next.workflow && name === next.stage,
    );
    if (stage === undefined) {
      throw new Error(
        `Thread workflow "${this.#run.workflow}" has no stage "${next.stage}" of "${next.workflow}".`,
      );
    }
    await this.#start(stage);
  }

  async #start(stage: ThreadWorkflowStage): Promise<void> {
    const { workflow, name } = stage;
    if (stage.kind === "bot") {
      const { bot, message } = stage;
      const { messageId } = await this.#post(
        `@${bot.id} ${message}`,
        {
          workflow,
          stage: name,
          status: "started",
        },
        [bot.id],
      );
      await this.#ctx.emit(
        ThreadStageStarted.create({
          ...this.#thread,
          workflow,
          stage: name,
          stepId: messageId,
          bot: bot.id,
        }),
      );
      return;
    }
    const sent: Envelope = await this.#ctx.sendCommand(
      stage.command.create(this.#run.input),
      { await: false },
    );
    await this.#ctx.emit(
      ThreadStageStarted.create({
        ...this.#thread,
        workflow,
        stage: name,
        stepId: sent.id,
      }),
    );
    await this.#post(`${stageLabel(name)} started`, {
      workflow,
      stage: name,
      stepId: sent.id,
      status: "started",
    });
  }

  async #finish(status: ThreadStageStatus, stopped?: true): Promise<void> {
    await this.#ctx.emit(
      ThreadWorkflowEnded.create({
        ...this.#thread,
        workflow: this.#run.workflow,
        status,
        ...(stopped === undefined ? {} : { stopped }),
      }),
    );
  }

  async #post(
    content: string,
    data: ThreadStageMessage,
    mentions?: string[],
  ): Promise<{ messageId: string }> {
    return await PostSystemMessage.call({
      ...this.#thread,
      content,
      data,
      ...(mentions === undefined ? {} : { mentions }),
    });
  }
}
