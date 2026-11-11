import { z } from "zod";
import {
  BotSessionFailed,
  BotSessionSucceeded,
  StepFailed,
  StepSucceeded,
} from "./stelis-events.js";
import { defineRunType, RESERVED_RUN_PREFIX, type RunDef } from "../runs/run.js";

export const STEP_RUN_TYPE = `${RESERVED_RUN_PREFIX}step`;

/**
 * One Run per `execute` call, tagged with the command whose handler made it.
 * The success schema is per step, so the outcomes here are loose.
 */
export const stepRun = defineRunType({
  tags: z.object({
    commandId: z.string(),
    handler: z.string(),
    command: z.string(),
    cwd: z.string().optional(),
    reopen: z.string().optional(),
  }),
  onSuccess: StepSucceeded,
  onFail: StepFailed,
});

export const BOT_SESSION_RUN_TYPE = `${RESERVED_RUN_PREFIX}bot.session`;

/**
 * One Run per bot session: the process a chat message starts. The exit code is
 * the outcome.
 */
export const botSessionRun = defineRunType({
  tags: z.object({
    bot: z.string(),
    chatId: z.string(),
    command: z.string(),
    cwd: z.string().optional(),
    reopen: z.boolean().optional(),
  }),
  onSuccess: BotSessionSucceeded,
  onFail: BotSessionFailed,
});

export const stelisRuns: Record<string, RunDef> = {
  [STEP_RUN_TYPE]: stepRun,
  [BOT_SESSION_RUN_TYPE]: botSessionRun,
};
