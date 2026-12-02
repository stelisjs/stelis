import { z } from "zod";
import type { Envelope } from "../../eventsourcing/definitions/event.js";
import {
  defineHandler,
  type HandlerContext,
  type HandlerDef,
} from "../../runs/definitions/reaction.js";
import {
  AdvanceWorkflow,
  PostSystemMessage,
  StartWorkflow,
  StopChannel,
  StopWorkflow,
} from "../../system/commands/stelis-commands.js";
import {
  StageEnded,
  StageStarted,
  WorkflowEnded,
  WorkflowStarted,
  type StageMessage,
  type StageStatus,
} from "../../system/events/stelis-events.js";
import type { WorkflowDef, WorkflowStage } from "../definitions/workflow.js";
import {
  currentStep,
  latestRun,
  stageLabel,
  workflowAtStep,
  workflowProjection,
  type WorkflowRun,
  type WorkflowSlot,
  type WorkflowStep,
} from "../projections/workflows.js";

export interface ListedWorkflows {
  channels: ReadonlyMap<string, readonly WorkflowDef<any>[]>;
  workflows: readonly WorkflowDef<any>[];
}

function workflowOf(
  listed: ListedWorkflows,
  channelId: string | undefined,
  id: string,
): WorkflowDef<any> {
  const workflow = (
    channelId === undefined ? listed.workflows : listed.channels.get(channelId)
  )?.find((each) => each.id === id);
  if (workflow === undefined) {
    throw new Error(
      channelId === undefined
        ? `The config lists no workflow "${id}" in \`workflows\`.`
        : `Channel "${channelId}" lists no workflow "${id}".`,
    );
  }
  return workflow;
}

export function startWorkflowHandler(listed: ListedWorkflows): HandlerDef {
  return defineHandler({
    trigger: StartWorkflow,
    handler: async ({ id: workflowRunId, payload }, ctx) => {
      const { channelId, threadId, only } = payload;
      if (channelId === undefined && threadId !== undefined) {
        throw new Error(`Thread "${threadId}" needs its channel.`);
      }
      const workflow = workflowOf(listed, channelId, payload.workflow);
      const stages = workflow.select(only);
      const state = await ctx.getState(workflowProjection);
      const latest = latestRun(state, payload);
      if (latest?.status === "running") {
        throw new Error(stillRunning(payload, latest.workflow));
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
        WorkflowStarted.create({
          workflowRunId,
          ...(channelId === undefined ? {} : { channelId }),
          ...(threadId === undefined ? {} : { threadId }),
          workflow: workflow.id,
          stages: stages.map(({ workflow, name, ...stage }) => ({
            workflow,
            stage: name,
            ...(stage.kind === "bot" ? { bot: stage.bot.id } : {}),
          })),
          input,
        }),
      );
      return { workflowRunId };
    },
  });
}

function stillRunning(
  { channelId, threadId }: WorkflowSlot,
  workflow: string,
): string {
  if (channelId === undefined) {
    return `Workflow "${workflow}" is still running.`;
  }
  const place =
    threadId === undefined ? `Channel ${channelId}` : `Thread ${threadId}`;
  return `${place} is still running "${workflow}".`;
}

function inputOf(
  workflow: WorkflowDef<any>,
  input: Record<string, unknown>,
): Record<string, unknown> {
  if (workflow.input === undefined) {
    return input;
  }
  const parsed = (workflow.input as z.ZodType).safeParse(input);
  if (!parsed.success) {
    throw new Error(
      `Workflow "${workflow.id}" refuses the input:\n${z.prettifyError(parsed.error)}`,
    );
  }
  return parsed.data as Record<string, unknown>;
}

export function stopWorkflowHandler(): HandlerDef {
  return defineHandler({
    trigger: StopWorkflow,
    handler: async ({ payload }) =>
      await AdvanceWorkflow.call({ cause: "stop", ...payload }),
  });
}

type Advance = z.infer<typeof AdvanceWorkflow.schema>;

interface Ending {
  status: StageStatus;
  reason?: string;
  messageId?: string;
  stopped?: true;
}

export function advanceWorkflowHandler(listed: ListedWorkflows): HandlerDef {
  return defineHandler({
    trigger: AdvanceWorkflow,
    handler: async ({ payload }, ctx) => {
      const state = await ctx.getState(workflowProjection);
      const run =
        payload.cause === "command"
          ? workflowAtStep(state, payload.commandId)
          : state[payload.workflowRunId];
      if (run?.status !== "running") {
        return { stopped: false };
      }
      const { stages } = workflowOf(listed, run.channelId, run.workflow);
      const advance = new WorkflowAdvance(ctx, run, stages);
      if (payload.cause === "stop") {
        await advance.stop(currentStep(run));
        return { stopped: true };
      }
      if (payload.cause === "started") {
        if (run.steps.length === 0) {
          await advance.next();
        }
        return { stopped: false };
      }
      const step = currentStep(run);
      const ending = step === undefined ? undefined : endingOf(step, payload);
      if (step === undefined || ending === undefined) {
        return { stopped: false };
      }
      await advance.end(step, ending);
      return { stopped: false };
    },
  });
}

function endingOf(step: WorkflowStep, payload: Advance): Ending | undefined {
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

class WorkflowAdvance {
  readonly #ctx: HandlerContext;
  readonly #run: WorkflowRun;
  readonly #stages: readonly WorkflowStage[];

  constructor(
    ctx: HandlerContext,
    run: WorkflowRun,
    stages: readonly WorkflowStage[],
  ) {
    this.#ctx = ctx;
    this.#run = run;
    this.#stages = stages;
  }

  get #id() {
    const { workflowRunId } = this.#run;
    return { workflowRunId };
  }

  get #place() {
    const { channelId, threadId } = this.#run;
    if (channelId === undefined) {
      throw new Error(
        `Workflow "${this.#run.workflow}" runs without a channel, so it has no bot stages.`,
      );
    }
    return { channelId, ...(threadId === undefined ? {} : { threadId }) };
  }

  async end(step: WorkflowStep, ending: Ending): Promise<void> {
    const { workflow, stage, stepId } = step;
    await this.#ctx.emit(
      StageEnded.create({
        ...this.#id,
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

  async stop(step: WorkflowStep | undefined): Promise<void> {
    const running = step?.status === "running" ? step : undefined;
    if (running !== undefined) {
      const { workflow, stage, stepId } = running;
      await this.#ctx.emit(
        StageEnded.create({
          ...this.#id,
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
      await StopChannel.call(this.#place);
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
        `Workflow "${this.#run.workflow}" has no stage "${next.stage}" of "${next.workflow}".`,
      );
    }
    await this.#start(stage);
  }

  async #start(stage: WorkflowStage): Promise<void> {
    const { workflow, name } = stage;
    if (stage.kind === "bot") {
      const { bot, message } = stage;
      const { messageId } = await PostSystemMessage.call({
        ...this.#place,
        content: `@${bot.id} ${message}`,
        data: { workflow, stage: name, status: "started" },
        mentions: [bot.id],
      });
      await this.#ctx.emit(
        StageStarted.create({
          ...this.#id,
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
      StageStarted.create({
        ...this.#id,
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

  async #finish(status: StageStatus, stopped?: true): Promise<void> {
    await this.#ctx.emit(
      WorkflowEnded.create({
        ...this.#id,
        workflow: this.#run.workflow,
        status,
        ...(stopped === undefined ? {} : { stopped }),
      }),
    );
  }

  async #post(content: string, data: StageMessage): Promise<void> {
    if (this.#run.channelId === undefined) {
      return;
    }
    await PostSystemMessage.call({ ...this.#place, content, data });
  }
}
