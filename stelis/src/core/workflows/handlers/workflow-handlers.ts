import { z } from "zod";
import type {
  Envelope,
  PendingEvent,
} from "../../eventsourcing/definitions/event.js";
import {
  defineHandler,
  type HandlerContext,
  type HandlerDef,
} from "../../runs/definitions/reaction.js";
import {
  FINISH_STAGE_TOOL,
  type RunAgentSessionOptions,
} from "../../sessions/services/session-launcher.js";
import {
  AdvanceWorkflow,
  AnswerStage,
  FinishStage,
  PostSystemMessage,
  RunAgentSession,
  SkipStage,
  StartWorkflow,
  StopChannel,
  StopWorkflow,
} from "../../system/commands/stelis-commands.js";
import {
  StageAnswered,
  StageEnded,
  StageStarted,
  WorkflowEnded,
  WorkflowStarted,
  workflowStream,
  type PlannedPart,
  type StageAttention,
  type StageStatus,
} from "../../system/events/stelis-events.js";
import {
  requiredBy,
  type StageContext,
  type WorkflowDef,
  type WorkflowPart,
  type WorkflowStage,
} from "../definitions/workflow.js";
import { workflowName } from "../definitions/workflow-name.js";
import { botNames } from "../../bots/projections/bot-names.js";
import {
  foldWorkflows,
  isSessionStage,
  isStageRun,
  isThreadStage,
  runningSteps,
  stageLabel,
  stepOfThread,
  workflowAtStep,
  workflowProgress,
  workflowProjection,
  type WorkflowProgress,
  type WorkflowRun,
  type WorkflowStep,
} from "../projections/workflows.js";

function workflowOf(
  workflows: readonly WorkflowDef<any>[],
  id: string,
): WorkflowDef<any> {
  const workflow = workflows.find((each) => each.id === id);
  if (workflow === undefined) {
    throw new Error(`The config lists no workflow "${id}" in \`workflows\`.`);
  }
  return workflow;
}

export function startWorkflowHandler(
  workflows: readonly WorkflowDef<any>[],
): HandlerDef {
  return defineHandler({
    trigger: StartWorkflow,
    handler: async ({ id: workflowRunId, payload }, ctx) => {
      const { cwd, from } = payload;
      const workflow = workflowOf(workflows, payload.workflow);
      const key = payload.key ?? workflowRunId;
      const title = payload.title ?? workflowName(workflow);
      const { run: latest } = await ctx.getState(workflowProgress, {
        streamId: workflowStream({ workflow: workflow.id, key }),
      });
      if (latest?.status === "running") {
        throw new Error(`"${title}" is still running.`);
      }
      const stages =
        from === undefined
          ? workflow.stages
          : stagesFrom(workflow, from, latest, title);
      const parts = workflow.parts.filter(({ id }) =>
        stages.some((stage) => stage.part === id),
      );
      const { supervisor } = workflow;
      if (
        supervisor !== undefined &&
        !Object.hasOwn(await ctx.getState(botNames), supervisor)
      ) {
        throw new Error(
          `Workflow "${workflow.id}" has the supervisor "${supervisor}", which is not a bot.`,
        );
      }
      const input = inputOf(workflow, payload.input);
      for (const stage of stages) {
        stagePayload(stage, input, { reports: [] });
      }
      await ctx.emit(
        WorkflowStarted.create({
          workflowRunId,
          key,
          title,
          workflow: workflow.id,
          parts: parts.map(({ id, requires, info }) => ({
            id,
            requires: [...requires],
            ...(info === undefined ? {} : { info: { ...info } }),
          })),
          stages: stages.map(({ part, name, command }) => ({
            part,
            stage: name,
            command: command.name,
          })),
          input,
          ...(cwd === undefined ? {} : { cwd }),
          ...(supervisor === undefined ? {} : { supervisor }),
        }),
      );
      return { workflowRunId };
    },
  });
}

function stagesFrom(
  { id, parts }: WorkflowDef<any>,
  { part, stage }: { part: string; stage: string },
  latest: WorkflowProgress | undefined,
  title: string,
): readonly WorkflowStage[] {
  const started = parts.find((each) => each.id === part);
  const at = started?.stages.findIndex(({ name }) => name === stage) ?? -1;
  if (started === undefined || at === -1) {
    throw new Error(
      `Workflow "${id}" has no stage "${stage}" in part "${part}".`,
    );
  }
  const done = (each: string) => latest?.done.includes(each) === true;
  const open = ({ id }: WorkflowPart, { name }: WorkflowStage) =>
    !latest?.succeeded[id]?.includes(name);
  const refuse = (missing: string) =>
    new Error(`"${title}" cannot start from stage "${stage}": ${missing}`);
  const required = started.requires.find((each) => !done(each));
  if (required !== undefined) {
    throw refuse(`part "${required}" that its part requires is not done.`);
  }
  const before = started.stages
    .slice(0, at)
    .find((each) => open(started, each));
  if (before !== undefined) {
    throw refuse(`stage "${before.name}" before it has not succeeded.`);
  }
  return parts.flatMap((each) => {
    if (each === started) {
      return each.stages.slice(at);
    }
    if (done(each.id) && !requiredBy(parts, each.id).has(part)) {
      return [];
    }
    const first = done(each.id)
      ? 0
      : each.stages.findIndex((stage) => open(each, stage));
    return each.stages.slice(Math.max(first, 0));
  });
}

function stagePayload(
  { name, command, payload }: WorkflowStage,
  input: Record<string, unknown>,
  context: StageContext,
): Record<string, unknown> {
  const given =
    typeof payload === "function"
      ? payload(input, context)
      : (payload ?? input);
  const parsed = command.schema.safeParse(given);
  if (!parsed.success) {
    throw new Error(
      `Stage "${name}" refuses the input:\n${z.prettifyError(parsed.error)}`,
    );
  }
  if (
    isSessionStage(command.name) &&
    (parsed.data as RunAgentSessionOptions).prompt === undefined
  ) {
    throw new Error(
      `Stage "${name}" refuses the input:\nThe payload has no prompt.`,
    );
  }
  return given as Record<string, unknown>;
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

interface Ending {
  status: StageStatus;
  reason?: string;
  message?: string;
  stopped?: true;
  skipped?: true;
}

export function advanceWorkflowHandler(
  workflows: readonly WorkflowDef<any>[],
): HandlerDef {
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
      const { stages } = workflowOf(workflows, run.workflow);
      const advance = new WorkflowAdvance(ctx, run, stages);
      if (payload.cause === "stop") {
        await advance.stop();
        return { stopped: true };
      }
      if (payload.cause === "started") {
        if (run.steps.length === 0) {
          await advance.startReady();
        }
        return { stopped: false };
      }
      if (payload.cause === "answered") {
        const step = runningSteps(run).find(
          ({ stepId }) => stepId === payload.stepId,
        );
        if (step !== undefined) {
          await advance.answer(step, payload.message);
        }
        return { stopped: false };
      }
      if (payload.cause === "reported" || payload.cause === "skipped") {
        const { cause, stepId, message } = payload;
        const step = runningSteps(run).find((each) => each.stepId === stepId);
        if (step !== undefined) {
          await advance.end(step, {
            status: "succeeded",
            ...(message === undefined ? {} : { message }),
            ...(cause === "skipped" ? { skipped: true } : {}),
          });
        }
        return { stopped: false };
      }
      if (payload.cause === "resumed") {
        for (const step of runningSteps(run)) {
          if (step.interrupted) {
            await advance.answer(
              step,
              "The app was closed while you worked on this. Go on from where you stopped.",
            );
          }
        }
        return { stopped: false };
      }
      if (payload.cause === "asked") {
        const step = runningSteps(run).find(
          ({ runId }) => runId === payload.runId,
        );
        if (step?.trouble !== undefined) {
          await advance.tell("stopped", step, step.trouble);
        } else if (step?.waiting && !isThreadStage(step.command)) {
          await advance.tell("asked", step, payload.message);
        }
        return { stopped: false };
      }
      const step = runningSteps(run).find(
        ({ commandId }) => commandId === payload.commandId,
      );
      if (step === undefined) {
        return { stopped: false };
      }
      const { status, reason, message } = payload;
      await advance.end(step, {
        status,
        ...(reason === undefined ? {} : { reason }),
        ...(message === undefined ? {} : { message }),
      });
      return { stopped: false };
    },
  });
}

class WorkflowAdvance {
  readonly #ctx: HandlerContext;
  readonly #stages: readonly WorkflowStage[];
  #run: WorkflowRun;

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

  get #of() {
    const { workflowRunId, workflow, key } = this.#run;
    return { workflowRunId, workflow, key };
  }

  async end(step: WorkflowStep, ending: Ending): Promise<void> {
    const { part, stage, stepId } = step;
    await this.#emit(
      StageEnded.create({ ...this.#of, part, stage, stepId, ...ending }),
    );
    if (ending.status === "failed") {
      await this.#endRunning("failed", `Stage "${stageLabel(stage)}" failed.`);
      await this.tell("failed", step, ending.reason);
      return;
    }
    await this.startReady();
  }

  async answer(step: WorkflowStep, message: string): Promise<void> {
    const { stepId, runId, part, bot } = step;
    if (isThreadStage(step.command) && bot !== undefined) {
      await PostSystemMessage.call({
        channelId: stepId,
        mentions: [bot],
        content: message,
      });
      return;
    }
    if (runId === undefined || !isSessionStage(step.command)) {
      return;
    }
    const stage = this.#stageOf(step);
    const sent = await this.#sendSession(stage, this.#payloadOf(stage), {
      prompt: message,
      resume: this.#run.sessions[part]?.id ?? runId,
    });
    await this.#emit(
      StageAnswered.create({
        ...this.#of,
        stepId,
        runId,
        commandId: sent.id,
        message,
      }),
    );
  }

  async stop(): Promise<void> {
    await this.#endRunning("stopped", "The workflow was stopped.");
  }

  async startReady(): Promise<void> {
    for (const part of this.#run.parts) {
      const stage = this.#readyStage(part);
      if (stage !== undefined) {
        await this.#start(stage);
      }
    }
    const { parts, done } = this.#run;
    if (parts.every(({ id }) => done.includes(id))) {
      await this.#finish("succeeded");
    }
  }

  async tell(
    status: StageAttention["status"],
    { stage, stepId }: WorkflowStep,
    text: string | undefined,
  ): Promise<void> {
    const { supervisor, workflowRunId, workflow, key, title } = this.#run;
    if (supervisor === undefined) {
      return;
    }
    const data: StageAttention = {
      workflowRunId,
      workflow,
      key,
      stage,
      stepId,
      status,
    };
    const what = {
      asked: [
        "ended its turn without finishing:",
        text ?? "It said nothing.",
        `Answer it with \`answerStage\` and the step id \`${stepId}\`, or ask the user here for what you need.`,
      ],
      stopped: [
        "stopped before the work was finished:",
        text ?? "No reason was given.",
        `The run waits. Start the stage again with \`answerStage\`, saying how to go on, or go on without it with \`skipStage\`. Both take the workflow run id \`${workflowRunId}\` and the step id \`${stepId}\`.`,
      ],
      failed: ["failed:", text ?? "No reason was given."],
    }[status];
    try {
      await PostSystemMessage.call({
        bot: supervisor,
        mentions: [supervisor],
        content: [
          `Stage "${stageLabel(stage)}" of the workflow run "${title}" ${what[0]}`,
          ...what.slice(1),
        ].join("\n\n"),
        data,
      });
    } catch (err) {
      this.#ctx.log(
        `Bot "${supervisor}" was not told that stage "${stage}" ${status}:`,
        err,
      );
    }
  }

  #readyStage({ id, requires }: PlannedPart): WorkflowStage | undefined {
    const { steps, stages, done } = this.#run;
    const here = steps.filter(({ part }) => part === id);
    if (
      here.some(({ status }) => status === "running") ||
      !requires.every((required) => done.includes(required))
    ) {
      return undefined;
    }
    const next = stages.find(
      ({ part, stage }) =>
        part === id &&
        !here.some(
          (step) => step.stage === stage && step.status === "succeeded",
        ),
    );
    return next === undefined ? undefined : this.#stageOf(next);
  }

  #stageOf({ part, stage }: { part: string; stage: string }): WorkflowStage {
    const found = this.#stages.find(
      (each) => each.part === part && each.name === stage,
    );
    if (found === undefined) {
      throw new Error(
        `Workflow "${this.#run.workflow}" has no stage "${stage}" in part "${part}".`,
      );
    }
    return found;
  }

  async #start(stage: WorkflowStage): Promise<void> {
    const { part, name, command } = stage;
    const payload = this.#payloadOf(stage);
    const resume = this.#run.sessions[part]?.id;
    const inThread = isThreadStage(command.name);
    const sent = isSessionStage(command.name)
      ? await this.#sendSession(stage, payload, {
          prompt: stagePrompt(name, payload, this.#run),
          ...(resume === undefined ? {} : { resume }),
        })
      : await this.#ctx.sendCommand(
          command.create(inThread ? { ...payload, ...this.#id } : payload),
          { await: false },
        );
    await this.#emit(
      StageStarted.create({
        ...this.#of,
        part,
        stage: name,
        stepId: sent.id,
        command: command.name,
        ...(inThread ? { bot: payload["bot"] as string } : {}),
      }),
    );
  }

  #payloadOf(stage: WorkflowStage): Record<string, unknown> {
    const { parts, reports, input } = this.#run;
    const requires = parts.find(({ id }) => id === stage.part)?.requires ?? [];
    return stagePayload(stage, input, {
      reports: requires.flatMap((part) => reports[part] ?? []),
    });
  }

  async #sendSession(
    { part, name, command }: WorkflowStage,
    payload: Record<string, unknown>,
    session: { prompt: string; resume?: string },
  ): Promise<Envelope> {
    const given = payload as RunAgentSessionOptions;
    const cwd = given.cwd ?? this.#run.cwd;
    return await this.#ctx.sendCommand(
      command.create({
        ...given,
        ...session,
        ...(cwd === undefined ? {} : { cwd }),
        tools: [...(given.tools ?? []), FINISH_STAGE_TOOL],
        endOn: FinishStage.name,
        keepAlive: false,
        tags: { ...given.tags, ...this.#id, part, stage: name },
      }),
      { await: false },
    );
  }

  async #endRunning(as: "failed" | "stopped", reason: string): Promise<void> {
    const running = runningSteps(this.#run);
    for (const { part, stage, stepId } of running) {
      await this.#emit(
        StageEnded.create({
          ...this.#of,
          part,
          stage,
          stepId,
          status: "failed",
          stopped: true,
          reason,
        }),
      );
    }
    await this.#finish("failed", as === "stopped" ? true : undefined);
    for (const { runId, stepId, command } of running) {
      if (isThreadStage(command)) {
        await this.#ctx.sendCommand(StopChannel.create({ channelId: stepId }), {
          await: false,
        });
      } else if (runId !== undefined) {
        await this.#ctx.kill(runId);
      }
    }
  }

  async #finish(status: StageStatus, stopped?: true): Promise<void> {
    await this.#emit(
      WorkflowEnded.create({
        ...this.#of,
        status,
        ...(stopped === undefined ? {} : { stopped }),
      }),
    );
  }

  async #emit(event: PendingEvent): Promise<void> {
    const { workflowRunId } = this.#run;
    const emitted = await this.#ctx.emit(event);
    this.#run =
      foldWorkflows({ [workflowRunId]: this.#run }, emitted)[workflowRunId] ??
      this.#run;
  }
}

function stagePrompt(
  stage: string,
  payload: Record<string, unknown>,
  { title, input }: WorkflowRun,
): string {
  return [
    `You work on the stage "${stageLabel(stage)}" of the workflow run "${title}".`,
    ...(Object.keys(input).length === 0
      ? []
      : [`The input of the run: ${JSON.stringify(input)}`]),
    (payload as RunAgentSessionOptions).prompt ?? "",
    "Call `finishStage` once the work of this stage is finished. If you cannot go on, do not call it: end your turn with what you need.",
  ].join("\n\n");
}

export function finishStageHandler(): HandlerDef {
  return defineHandler({
    trigger: FinishStage,
    handler: async ({ runId }, ctx) => {
      const state = await ctx.getState(workflowProjection);
      if (runId === undefined || !isStageRun(state, runId)) {
        throw new Error("This session works on no stage of a workflow.");
      }
      return {};
    },
  });
}

export function answerStageHandler(): HandlerDef {
  return defineHandler({
    trigger: AnswerStage,
    handler: async ({ payload: { workflowRunId, stepId, message } }, ctx) => {
      const state = await ctx.getState(workflowProjection);
      const run = state[workflowRunId];
      const step = runningSteps(run).find((each) => each.stepId === stepId);
      if (
        run?.status !== "running" ||
        step === undefined ||
        !(isSessionStage(step.command) || isThreadStage(step.command)) ||
        step.runId === undefined
      ) {
        throw new Error(
          `Workflow run "${workflowRunId}" runs no session as step "${stepId}".`,
        );
      }
      if (!step.waiting) {
        throw new Error(
          `Stage "${stageLabel(step.stage)}" does not wait for an answer.`,
        );
      }
      await AdvanceWorkflow.call({
        cause: "answered",
        workflowRunId,
        stepId,
        message,
      });
      return {};
    },
  });
}

export function skipStageHandler(): HandlerDef {
  return defineHandler({
    trigger: SkipStage,
    handler: async ({ payload: { workflowRunId, stepId, message } }, ctx) => {
      const state = await ctx.getState(workflowProjection);
      const found = stepOfThread(state, stepId);
      if (found?.run.workflowRunId !== workflowRunId) {
        throw new Error(
          `Workflow run "${workflowRunId}" has no bot at work on step "${stepId}".`,
        );
      }
      if (!found.step.waiting) {
        throw new Error(
          `The work on stage "${stageLabel(found.step.stage)}" has not stopped.`,
        );
      }
      await AdvanceWorkflow.call({
        cause: "skipped",
        workflowRunId,
        stepId,
        ...(message === undefined ? {} : { message }),
      });
      return {};
    },
  });
}
