import { z } from "zod";
import type { BotDef, BotSession } from "../../bots/definitions/bot.js";
import type {
  Envelope,
  PendingEvent,
} from "../../eventsourcing/definitions/event.js";
import {
  defineHandler,
  defineRunHandler,
  STELIS_HOST,
  type HandlerContext,
  type HandlerDef,
} from "../../runs/definitions/reaction.js";
import {
  AdvanceWorkflow,
  AnswerStage,
  FinishStage,
  PostSystemMessage,
  RunStageSession,
  StartWorkflow,
  StopWorkflow,
} from "../../system/commands/stelis-commands.js";
import {
  StageAnswered,
  StageEnded,
  StageStarted,
  WorkflowEnded,
  WorkflowStarted,
  type PlannedPart,
  type StageAttention,
  type StageStatus,
} from "../../system/events/stelis-events.js";
import {
  requiredBy,
  type WorkflowDef,
  type WorkflowPart,
  type WorkflowStage,
} from "../definitions/workflow.js";
import { workflowName } from "../definitions/workflow-name.js";
import {
  foldWorkflows,
  isStageRun,
  latestRun,
  runningSteps,
  stageLabel,
  workflowAtStep,
  workflowProjection,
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
      const state = await ctx.getState(workflowProjection);
      const latest = latestRun(state, { workflow: workflow.id, key });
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
          key,
          title,
          workflow: workflow.id,
          parts: parts.map(({ id, requires }) => ({
            id,
            requires: [...requires],
          })),
          stages: stages.map(({ part, name, ...stage }) => ({
            part,
            stage: name,
            ...(stage.kind === "bot" ? { bot: stage.bot.id } : {}),
          })),
          input,
          ...(cwd === undefined ? {} : { cwd }),
          ...(workflow.supervisor === undefined
            ? {}
            : { supervisor: workflow.supervisor.id }),
        }),
      );
      return { workflowRunId };
    },
  });
}

function stagesFrom(
  { id, parts }: WorkflowDef<any>,
  { part, stage }: { part: string; stage: string },
  latest: WorkflowRun | undefined,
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
      if (payload.cause === "asked") {
        const step = runningSteps(run).find(
          ({ runId }) => runId === payload.runId,
        );
        if (step?.waiting) {
          await advance.tell("asked", step, payload.message);
        }
        return { stopped: false };
      }
      const step = runningSteps(run).find(
        ({ stepId }) => stepId === payload.commandId,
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

  async end(step: WorkflowStep, ending: Ending): Promise<void> {
    const { part, stage, stepId } = step;
    await this.#emit(
      StageEnded.create({ ...this.#id, part, stage, stepId, ...ending }),
    );
    if (ending.status === "failed") {
      await this.#endRunning("failed", `Stage "${stageLabel(stage)}" failed.`);
      await this.tell("failed", step, ending.reason);
      return;
    }
    await this.startReady();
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
    const what =
      status === "asked"
        ? [
            "ended its turn without finishing:",
            text ?? "It said nothing.",
            `Answer it with \`answerStage\` and the step id \`${stepId}\`, or ask the user here for what you need.`,
          ]
        : ["failed:", text ?? "No reason was given."];
    try {
      await PostSystemMessage.call({
        bot: supervisor,
        mentions: [supervisor],
        content: [
          `Stage "${stageLabel(stage)}" of the workflow run "${title}" (\`${workflowRunId}\`) ${what[0]}`,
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
    const { steps, stages, done, workflow } = this.#run;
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
    if (next === undefined) {
      return undefined;
    }
    const stage = this.#stages.find(
      ({ part, name }) => part === id && name === next.stage,
    );
    if (stage === undefined) {
      throw new Error(
        `Workflow "${workflow}" has no stage "${next.stage}" in part "${id}".`,
      );
    }
    return stage;
  }

  async #start(stage: WorkflowStage): Promise<void> {
    const { part, name } = stage;
    const sent: Envelope = await this.#ctx.sendCommand(
      stage.kind === "bot"
        ? RunStageSession.create({ ...this.#id, part, stage: name })
        : stage.command.create(this.#run.input),
      { await: false },
    );
    await this.#emit(
      StageStarted.create({
        ...this.#id,
        part,
        stage: name,
        stepId: sent.id,
        ...(stage.kind === "bot" ? { bot: stage.bot.id } : {}),
      }),
    );
  }

  async #endRunning(as: "failed" | "stopped", reason: string): Promise<void> {
    const running = runningSteps(this.#run);
    for (const { part, stage, stepId } of running) {
      await this.#emit(
        StageEnded.create({
          ...this.#id,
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
    for (const { bot, runId } of running) {
      if (bot === undefined && runId !== undefined) {
        await this.#ctx.kill(runId);
      }
    }
  }

  async #finish(status: StageStatus, stopped?: true): Promise<void> {
    await this.#emit(
      WorkflowEnded.create({
        ...this.#id,
        workflow: this.#run.workflow,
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

const STEP_POLL_MS = 25;
const STEP_POLLS = 200;

async function runAtStep(
  ctx: HandlerContext,
  workflowRunId: string,
  stepId: string,
): Promise<WorkflowRun> {
  for (let poll = 0; ; poll++) {
    const state = await ctx.getState(workflowProjection);
    const run = state[workflowRunId];
    if (run === undefined) {
      throw new Error(`No workflow run "${workflowRunId}" is the latest one.`);
    }
    if (
      run.steps.some((step) => step.stepId === stepId) ||
      poll === STEP_POLLS
    ) {
      return run;
    }
    await new Promise((resolve) => setTimeout(resolve, STEP_POLL_MS));
  }
}

function cli(
  bot: BotDef,
  key: "newSession" | "reopenTerminal",
  session: BotSession,
): string | undefined {
  const given = bot[key];
  return typeof given === "function"
    ? (given as (session: BotSession, config: unknown) => string)(
        session,
        bot.config,
      )
    : given;
}

function stagePrompt(
  bot: BotDef,
  message: string,
  stage: string,
  { title, input }: WorkflowRun,
  fresh: boolean,
): string {
  return [
    ...(fresh && bot.instructions !== undefined ? [bot.instructions] : []),
    `You work on the stage "${stageLabel(stage)}" of the workflow run "${title}".`,
    ...(Object.keys(input).length === 0
      ? []
      : [`The input of the run: ${JSON.stringify(input)}`]),
    message,
    "Call `finishStage` once the work of this stage is finished. If you cannot go on, do not call it: end your turn with what you need.",
  ].join("\n\n");
}

export function runStageSessionHandler(
  workflows: readonly WorkflowDef<any>[],
): HandlerDef {
  return defineRunHandler({
    trigger: RunStageSession,
    concurrency: { limit: Infinity },
    handler: async ({ id: stepId, payload }, ctx) => {
      const { workflowRunId } = payload;
      const run = await runAtStep(ctx, workflowRunId, stepId);
      const found = workflowOf(workflows, run.workflow).stages.find(
        ({ part, name }) => part === payload.part && name === payload.stage,
      );
      if (found?.kind !== "bot") {
        throw new Error(
          `Workflow "${run.workflow}" has no bot stage "${payload.stage}" in part "${payload.part}".`,
        );
      }
      const bot =
        ctx[STELIS_HOST]?.chats?.bots().find(({ id }) => id === found.bot.id) ??
        found.bot;
      const cwd = run.cwd ?? bot.cwd;
      let resumed = run.sessions[bot.id];
      let prompt = stagePrompt(
        bot,
        found.message,
        found.name,
        run,
        resumed === undefined,
      );
      for (;;) {
        if (resumed !== undefined) {
          await ctx.kill(resumed.runId);
        }
        const sessionId = resumed?.id;
        let started = "";
        const session = (runId: string): BotSession => ({
          prompt,
          runId,
          ...(sessionId === undefined ? {} : { resume: sessionId }),
          ...(cwd === undefined ? {} : { cwd }),
          mcpTools: bot.mcpTools,
        });
        const ending = await ctx.execute({
          ...(cwd === undefined ? {} : { cwd }),
          tags: ({ runId }) => ({
            stepId,
            workflowRunId,
            bot: bot.id,
            session: { id: sessionId ?? runId, prompt },
          }),
          command: ({ runId }) => {
            started = runId;
            return cli(bot, "newSession", session(runId))!;
          },
          ...(bot.reopenTerminal === undefined
            ? {}
            : {
                reopen: ({ runId }: { runId: string }) =>
                  cli(bot, "reopenTerminal", session(runId))!,
              }),
          endOn: (entry, { runId }) =>
            (FinishStage.is(entry) && entry.runId === runId) ||
            (StageAnswered.is(entry) && entry.payload.runId === runId) ||
            (StageEnded.is(entry) && entry.payload.stepId === stepId),
        });
        if (ending.status !== "succeeded") {
          throw new Error(
            ending.reason ??
              `The session exited with code ${ending.exitCode ?? "unknown"} without finishing the stage.`,
          );
        }
        const { entry } = ending;
        if (entry !== undefined && StageAnswered.is(entry)) {
          resumed = { id: sessionId ?? started, runId: started };
          prompt = entry.payload.message;
          continue;
        }
        const message =
          entry !== undefined && FinishStage.is(entry)
            ? entry.payload.message
            : undefined;
        return message === undefined ? {} : { message };
      }
    },
  });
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
        step?.bot === undefined ||
        step.runId === undefined
      ) {
        throw new Error(
          `Workflow run "${workflowRunId}" runs no bot stage as step "${stepId}".`,
        );
      }
      if (!step.waiting) {
        throw new Error(
          `Stage "${stageLabel(step.stage)}" does not wait for an answer.`,
        );
      }
      await ctx.emit(
        StageAnswered.create({
          workflowRunId,
          stepId,
          runId: step.runId,
          message,
        }),
      );
      return {};
    },
  });
}
