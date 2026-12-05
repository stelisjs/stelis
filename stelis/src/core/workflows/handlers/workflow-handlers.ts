import { z } from "zod";
import type { BotDef, BotSession } from "../../bots/definitions/bot.js";
import type { Envelope } from "../../eventsourcing/definitions/event.js";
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
  type StageAttention,
  type StageStatus,
} from "../../system/events/stelis-events.js";
import type { WorkflowDef, WorkflowStage } from "../definitions/workflow.js";
import { workflowName } from "../definitions/workflow-name.js";
import {
  currentStep,
  isStageRun,
  latestRun,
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
  { id, stages }: WorkflowDef<any>,
  { part, stage }: { part: string; stage: string },
  latest: WorkflowRun | undefined,
  title: string,
): readonly WorkflowStage[] {
  const at = stages.findIndex(
    (each) => each.part === part && each.name === stage,
  );
  if (at === -1) {
    throw new Error(
      `Workflow "${id}" has no stage "${stage}" in part "${part}".`,
    );
  }
  const [first] = latest?.stages ?? [];
  const started = stages.findIndex(
    (each) => each.part === first?.part && each.name === first.stage,
  );
  const succeeded =
    latest?.steps.filter(({ status }) => status === "succeeded").length ?? 0;
  const reached = started === -1 ? 0 : started + succeeded;
  if (at > reached) {
    throw new Error(
      `"${title}" cannot start from stage "${stage}": stage "${stages[reached]?.name}" before it has not succeeded.`,
    );
  }
  return stages.slice(at);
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
      if (step?.status !== "running") {
        return { stopped: false };
      }
      if (payload.cause === "asked") {
        if (step.waiting && step.runId === payload.runId) {
          await advance.tell("asked", step, payload.message);
        }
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

  async end(step: WorkflowStep, ending: Ending): Promise<void> {
    const { part, stage, stepId } = step;
    await this.#ctx.emit(
      StageEnded.create({ ...this.#id, part, stage, stepId, ...ending }),
    );
    if (ending.status === "failed") {
      await this.#finish("failed");
      await this.tell("failed", step, ending.reason);
      return;
    }
    await this.next();
  }

  async stop(step: WorkflowStep | undefined): Promise<void> {
    const running = step?.status === "running" ? step : undefined;
    if (running !== undefined) {
      const { part, stage, stepId } = running;
      await this.#ctx.emit(
        StageEnded.create({
          ...this.#id,
          part,
          stage,
          stepId,
          status: "failed",
          stopped: true,
          reason: "The workflow was stopped.",
        }),
      );
    }
    await this.#finish("failed", true);
    if (running?.bot === undefined && running?.runId !== undefined) {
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
      ({ part, name }) => part === next.part && name === next.stage,
    );
    if (stage === undefined) {
      throw new Error(
        `Workflow "${this.#run.workflow}" has no stage "${next.stage}" in part "${next.part}".`,
      );
    }
    await this.#start(stage);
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
            "Answer it with `answerStage`, or ask the user here for what you need.",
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

  async #start(stage: WorkflowStage): Promise<void> {
    const { part, name } = stage;
    const sent: Envelope = await this.#ctx.sendCommand(
      stage.kind === "bot"
        ? RunStageSession.create({ ...this.#id, part, stage: name })
        : stage.command.create(this.#run.input),
      { await: false },
    );
    await this.#ctx.emit(
      StageStarted.create({
        ...this.#id,
        part,
        stage: name,
        stepId: sent.id,
        ...(stage.kind === "bot" ? { bot: stage.bot.id } : {}),
      }),
    );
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
    if (currentStep(run)?.stepId === stepId || poll === STEP_POLLS) {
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
    handler: async ({ payload: { workflowRunId, message } }, ctx) => {
      const state = await ctx.getState(workflowProjection);
      const run = state[workflowRunId];
      const step = currentStep(run);
      if (
        run?.status !== "running" ||
        step?.status !== "running" ||
        step.bot === undefined ||
        step.runId === undefined
      ) {
        throw new Error(
          `Workflow run "${workflowRunId}" runs no bot stage to answer.`,
        );
      }
      if (!step.waiting) {
        throw new Error(
          `Stage "${stageLabel(step.stage)}" does not wait for an answer.`,
        );
      }
      const { stepId, runId } = step;
      await ctx.emit(
        StageAnswered.create({ workflowRunId, stepId, runId, message }),
      );
      return {};
    },
  });
}
