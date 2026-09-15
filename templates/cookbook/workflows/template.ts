import { fileURLToPath } from "node:url";
import { defineWorkflow, shellQuote } from "stelisjs";
import { z } from "zod";
import { ChangeTemplate } from "../commands/commands.ts";

const root = fileURLToPath(new URL("../", import.meta.url));
const claude =
  'claude --model sonnet --mcp-config .mcp.json --strict-mcp-config --allowedTools "Read,Glob,Grep,Edit,Write,Bash,mcp__stelis" --permission-mode dontAsk';
const TemplateResult = z.object({
  summary: z.string().trim().min(1),
  files: z.array(z.string().trim().min(1)),
  restartRequired: z.boolean(),
});

export const changeTemplate = defineWorkflow({
  name: "changeTemplate",
  trigger: ChangeTemplate,
  maxConcurrent: 1,
  handler: async ({ payload }, { execute }) => {
    const prompt = (
      taskId: string,
    ) => `Apply the requested change to the cookbook source in your working directory.
Read the project instructions and relevant code before editing. Preserve existing user edits,
translations and compatibility with saved recipe, pantry and language events.
Update documentation and tests for changed behavior. Keep edits within this project;
leave installed dependencies, runtime files and saved cookbook data unchanged.
Leave changes uncommitted and keep the server running. Report whether a restart is required.
The workflow runs typechecking and tests after you return the result.

Always communicate in English, regardless of the cookbook language.
Read your result contract and existing Asks with stelis_get_task using taskId ${taskId}.
If essential information is missing, call stelis_ask with that taskId and a questions object
with stable keys. Wait on the returned Ask ID with stelis_wait; the bot relays the human's
answers. Reuse pending Asks instead of creating duplicates.
When the work is ready and questions are answered, return the result with stelis_success.
If blocked, call stelis_fail with data {"reason":"specific explanation"}.
Use project-relative paths in files. Include any partial edits in a failure report.

Human request:
${JSON.stringify(payload.request)}`;
    const result = TemplateResult.parse(
      await execute({
        cwd: root,
        command: ({ taskId }) => `${claude} --session-id ${taskId} ${shellQuote(prompt(taskId))}`,
        result: TemplateResult.shape,
        reopen: ({ taskId }) => `${claude} --resume ${taskId}`,
      }),
    );
    await execute({
      cwd: root,
      command: "pnpm exec tsc --project tsconfig.json && pnpm exec vitest run",
    });
    return { ...result, checks: ["pnpm exec tsc --project tsconfig.json", "pnpm exec vitest run"] };
  },
});
