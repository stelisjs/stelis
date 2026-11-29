import { z } from "zod";
import {
  defineRunType,
  RESERVED_RUN_PREFIX,
  type RunDef,
} from "../../runs/definitions/run.js";

export const STEP_RUN_TYPE = `${RESERVED_RUN_PREFIX}step`;

export const stepRun = defineRunType({
  tags: z.object({
    commandId: z.string(),
    handler: z.string(),
    command: z.string(),
    cwd: z.string().optional(),
    reopen: z.string().optional(),
  }),
  success: z.looseObject({}),
  failure: z.looseObject({
    exitCode: z.number().optional(),
    reason: z.string().optional(),
  }),
});

export const BOT_SESSION_RUN_TYPE = `${RESERVED_RUN_PREFIX}bot.session`;

export const botSessionRun = defineRunType({
  tags: z.object({
    bot: z.string(),
    channelId: z.string(),
    command: z.string(),
    cwd: z.string().optional(),
  }),
  success: z.looseObject({ exitCode: z.number().optional() }),
  failure: z.looseObject({
    exitCode: z.number().optional(),
    reason: z.string().optional(),
    stopped: z.boolean().optional(),
  }),
});

export const stelisRuns: Record<string, RunDef> = {
  [STEP_RUN_TYPE]: stepRun,
  [BOT_SESSION_RUN_TYPE]: botSessionRun,
};
