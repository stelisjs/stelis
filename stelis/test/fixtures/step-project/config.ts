import { z } from "zod";
import {
  command,
  defineHandler,
  event,
  ExecuteCliCommand,
  type HandlerContext,
  type StelisConfig,
  chatHandlers,
  executeCliCommandHandler,
  readSessionTitleHandler,
  reopenRunHandler,
  runAgentSessionHandler,
} from "stelisjs";

const IssueAssigned = event("IssueAssigned", z.object({ url: z.string() }));
const AssignIssue = command("AssignIssue", z.object({ url: z.string() }));
const SlowRequested = command("SlowRequested", z.object({}));
const PlanShipped = event("PlanShipped", z.object({ plan: z.string() }));

async function run({ sendCommand }: HandlerContext, command: string): Promise<string> {
  const ran = await sendCommand(ExecuteCliCommand.create({ command }));
  if (ran.status !== "done") {
    throw new Error(ran.reason ?? `${command} did not run.`);
  }
  const { exitCode, output } = ran.result!;
  if (exitCode !== 0) {
    throw new Error(`${command} exited with code ${exitCode}.`);
  }
  return output.trim();
}

const assignIssue = defineHandler({
  trigger: AssignIssue,
  handler: async ({ payload }, ctx) => {
    await ctx.emit(IssueAssigned.create(payload));
    await run(ctx, "true");
    const plan = await run(ctx, `echo "plan for ${payload.url}"`);
    await run(ctx, `echo "consumed: ${plan}"`);
    await ctx.emit(PlanShipped.create({ plan }));
  },
});

const slow = defineHandler({
  trigger: SlowRequested,
  handler: async (_slow, ctx) => {
    await run(ctx, "sleep 600");
  },
});

export default {
  port: Number(process.env.STELIS_PORT ?? 0),
  db: process.env.DATABASE_URL ?? "postgres://stelis:stelis@localhost:5432/stelis",
  events: { IssueAssigned, PlanShipped },
  commands: { SlowRequested, AssignIssue },
  handlers: [
    executeCliCommandHandler,
    reopenRunHandler,
    runAgentSessionHandler,
    readSessionTitleHandler,
    ...chatHandlers,
    assignIssue,
    slow,
  ],
} satisfies StelisConfig;
