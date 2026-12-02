import { defineProcessManager, PostSystemMessage } from "stelisjs";
import {
  ChannelMessageSent,
  CommandFailed,
  CommandHandled,
  RunStarted,
  type Envelope,
} from "stelisjs/events";
import { StartScenario } from "../commands/commands.ts";
import { ScenarioStarted, WorkflowStarted } from "../events/events.ts";
import { isCliStage, JOBS_CHANNEL, type StageEntry } from "../events/schema.ts";
import { isBotStage, stageOf } from "../job-search.config.ts";
import {
  jobOfStep,
  jobOfThread,
  jobSearchProjection,
  nextScenario,
  nextStage,
  type Job,
  type Step,
} from "../projections/jobSearch.ts";
import { entryText } from "../projections/status.ts";

const RETURNED_FAILURES = 3;
const OUTPUT_TAIL = 4_000;

async function startStage(job: Job, name: string, message?: string) {
  const stage = stageOf(job.scenario!, name);
  const { jobNum } = job;
  if (!isBotStage(stage)) {
    await stage.send({ jobNum }, { await: false });
    return;
  }
  const { bot } = stage;
  await PostSystemMessage.send({
    ...job.thread,
    content: `@${bot.id} ${message ?? stage.message}`,
    mentions: [bot.id],
    data: { jobNum, stage: name, status: "started" },
  });
}

export const runWorkflow = defineProcessManager({
  trigger: WorkflowStarted,
  handler: async ({ payload: { jobNum, scenarios } }) => {
    const [scenario] = scenarios;
    if (scenario !== undefined) {
      await StartScenario.send({ jobNum, scenario }, { await: false });
    }
  },
});

export const runFirstStage = defineProcessManager({
  trigger: ScenarioStarted,
  handler: async ({ payload: { jobNum } }, { getState }) => {
    const state = await getState(jobSearchProjection);
    const job = state.jobs[jobNum];
    const [first] = job?.stages ?? [];
    if (job !== undefined && first !== undefined) {
      await startStage(job, first);
    }
  },
});

function endedStep(job: Job | undefined, event: Envelope): Step | undefined {
  const current = job?.steps.at(-1);
  if (current?.status !== "done") {
    return undefined;
  }
  if (CommandHandled.is(event)) {
    return current.stepId === event.payload.commandId ? current : undefined;
  }
  return ChannelMessageSent.is(event) &&
    current.messageId === event.payload.messageId
    ? current
    : undefined;
}

export const runNextStage = defineProcessManager({
  trigger: [CommandHandled, ChannelMessageSent],
  where: (event) =>
    CommandHandled.is(event)
      ? isCliStage(event.payload.command)
      : ChannelMessageSent.is(event) &&
        event.payload.done === true &&
        event.payload.channelId === JOBS_CHANNEL,
  handler: async (event, { getState }) => {
    const state = await getState(jobSearchProjection);
    const job = CommandHandled.is(event)
      ? jobOfStep(state, event.payload.commandId)
      : ChannelMessageSent.is(event)
        ? jobOfThread(state, event.payload.threadId)
        : undefined;
    const step = endedStep(job, event);
    if (job === undefined || step === undefined) {
      return;
    }
    const next = nextStage(job, step.stage);
    if (next !== undefined) {
      await startStage(job, next);
      return;
    }
    const scenario = nextScenario(job);
    if (scenario !== undefined) {
      await StartScenario.send(
        { jobNum: job.jobNum, scenario },
        { await: false },
      );
    }
  },
});

const tailOf = (output: string) =>
  output.length > OUTPUT_TAIL ? `…${output.slice(-OUTPUT_TAIL)}` : output;

export const returnFailure = defineProcessManager({
  trigger: CommandFailed,
  where: ({ payload }) => isCliStage(payload.command),
  handler: async ({ payload: { commandId } }, { getState }) => {
    const state = await getState(jobSearchProjection);
    const job = jobOfStep(state, commandId);
    const step = job?.steps.find((each) => each.stepId === commandId);
    if (job === undefined || step === undefined) {
      return;
    }
    const failures = job.steps.filter(
      (each) => each.stage === step.stage && each.status === "failed",
    );
    if (failures.indexOf(step) >= RETURNED_FAILURES) {
      return;
    }
    const before = job.stages.slice(0, job.stages.indexOf(step.stage));
    const botStage = before.findLast((name) => !isCliStage(name));
    if (botStage !== undefined) {
      await startStage(
        job,
        botStage,
        `${step.stage} failed:\n\n\`\`\`\n${tailOf(step.output ?? "")}\n\`\`\``,
      );
    }
  },
});

function stepIdOf(event: Envelope): string | undefined {
  if (RunStarted.is(event)) {
    const stepId = event.payload.tags["stepId"];
    return typeof stepId === "string" ? stepId : undefined;
  }
  if (CommandHandled.is(event) || CommandFailed.is(event)) {
    const { command, commandId } = event.payload;
    return isCliStage(command) ? commandId : undefined;
  }
  return undefined;
}

export const postStageEntries = defineProcessManager({
  trigger: [RunStarted, CommandHandled, CommandFailed],
  where: (event) => stepIdOf(event) !== undefined,
  handler: async (event, { getState }) => {
    const stepId = stepIdOf(event);
    const state = await getState(jobSearchProjection);
    const job = jobOfStep(state, stepId);
    const step = job?.steps.find((each) => each.stepId === stepId);
    if (job === undefined || step === undefined || !isCliStage(step.stage)) {
      return;
    }
    const ended = !RunStarted.is(event);
    const statuses: StageEntry["status"][] = [
      ...(!ended || step.runId === undefined ? ["started" as const] : []),
      ...(ended
        ? [
            step.status === "failed"
              ? ("failed" as const)
              : ("succeeded" as const),
          ]
        : []),
    ];
    for (const status of statuses) {
      const entry: StageEntry = {
        jobNum: job.jobNum,
        stepId: step.stepId,
        stage: step.stage,
        status,
      };
      await PostSystemMessage.send({
        ...job.thread,
        content: entryText(entry),
        data: entry,
      });
    }
  },
});
