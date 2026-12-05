import {
  ChannelSystemMessagePosted,
  FinishStage,
  RunStageSession,
  RunStarted,
  sessionTagOf,
  StageAttention,
} from "stelisjs/events";
import { app, endTurn, state } from "stelisjs/testing";
import { vi } from "vitest";
import { APPLICATION_WRITER, ASSISTANT } from "../events/schema.ts";
import {
  jobSearchProjection,
  searchRunOf,
  workflowOf,
} from "../projections/jobSearch.ts";
import { passing, type Script } from "./steps.ts";

export function workflowOfJob(jobNum: number) {
  return workflowOf(state(jobSearchProjection), { jobNum });
}

const SKILL = /`job-search:([a-z-]+)`/;

export interface StageSession {
  runId: string;
  prompt: string;
  skill?: string;
  cwd?: string;
  finish(message?: string): Promise<void>;
  ask(question: string): Promise<void>;
}

type Exit = { exitCode: number; output: string };

export type Stage = (
  session: StageSession,
) => void | Exit | Promise<void | Exit>;

const pending = () => new Promise<never>(() => {});

export const assistant =
  (stage: Stage, cli: Script = passing()): Script =>
  async (step) => {
    if (step.handler !== RunStageSession.name) {
      return await cli(step);
    }
    const { runId, cwd } = step;
    const prompt = sessionTagOf(step.tags)?.prompt ?? "";
    const skill = SKILL.exec(prompt)?.[1];
    const exit = await stage({
      runId,
      prompt,
      ...(skill === undefined ? {} : { skill }),
      ...(cwd === undefined ? {} : { cwd }),
      finish: async (message) => {
        await app().send(
          FinishStage.create(message === undefined ? {} : { message }),
          { runId },
        );
      },
      ask: (question) => endTurn(runId, question),
    });
    return exit ?? (await pending());
  };

export const bySkill =
  (skills: Record<string, Stage>): Stage =>
  (session) =>
    skills[session.skill ?? ""]?.(session);

const PARTS = ["research-job", "tailor-cv", "answer-form"];

export const reaching = (skill: string, stage: Stage = () => {}): Stage =>
  bySkill({
    ...Object.fromEntries(
      PARTS.slice(0, PARTS.indexOf(skill)).map((each) => [
        each,
        (session: StageSession) => session.finish(),
      ]),
    ),
    [skill]: stage,
  });

export const sessionsOf = (bot: string) =>
  app().log.flatMap((entry) => {
    if (!RunStarted.is(entry)) {
      return [];
    }
    const { runId, tags } = entry.payload;
    const session = sessionTagOf(tags);
    if (
      tags["bot"] !== bot ||
      typeof tags["stepId"] !== "string" ||
      session === undefined
    ) {
      return [];
    }
    return [
      {
        runId,
        stepId: tags["stepId"],
        workflowRunId: tags["workflowRunId"],
        sessionId: session.id,
        prompt: session.prompt ?? "",
        cwd: tags["cwd"],
      },
    ];
  });

export const askedFor = (skill: string) =>
  [ASSISTANT, APPLICATION_WRITER]
    .flatMap(sessionsOf)
    .filter(({ prompt }) => prompt.includes(`\`job-search:${skill}\``));

export const systemMessages = () =>
  app()
    .log.filter((entry) => ChannelSystemMessagePosted.is(entry))
    .map((entry) =>
      ChannelSystemMessagePosted.is(entry) ? entry.payload : undefined,
    )
    .filter((payload) => payload !== undefined);

export const notices = () =>
  systemMessages().flatMap(({ channelId, content, mentions, data }) => {
    const notice = StageAttention.safeParse(data);
    return notice.success
      ? [{ channelId, content, mentions, ...notice.data }]
      : [];
  });

export const searchRun = () => searchRunOf(state(jobSearchProjection));

export const eventually = <T>(check: () => T) =>
  vi.waitFor(check, { timeout: 10_000 });
