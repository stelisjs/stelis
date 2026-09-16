import { defineBot, shellQuote } from "stelisjs";
import { changeTemplate } from "../workflows/template.ts";
import { WorkflowStatus } from "../commands/commands.ts";
import { templateBotConfig } from "./config.ts";

export const templateBot = defineBot({
  name: templateBotConfig.name,
  state: async (session) => {
    const recentMessages = await session.getMessages({ withinMs: 5 * 60_000 });
    return {
      messages: session.messages.map((message) => message.content).join("\n\n"),
      recentMessages: JSON.stringify(
        recentMessages.map(({ messageId, from, content }) => ({ messageId, from, content })),
      ),
      historyQuery: JSON.stringify({
        before: recentMessages[0]?.messageId ?? session.messages[0]?.messageId,
        limit: 10,
        order: "desc",
      }),
    };
  },
  prompt: (state) => `Help the human change this cookbook application's code, design, workflows,
tests and documentation. Direct recipe and pantry content requests to the cookbook assistant.
Tell the human what work you are starting, then pass their full request and clarifications
to changeTemplate. Ask the human directly in chat if essential information is missing,
then finish the turn. Start the worker once you have their answer.
Summarize the result, changed files, checks and any required server restart.
Source edits may remain after a failed or interrupted workflow; they are not rolled back.

Call WorkflowStatus at the start of each turn to recover this chat's work.
Check the recorded workflow status before retrying work the human requests.
An unfinished workflow may have been interrupted; do not assume it is still running.
Report completion only after the workflow succeeds. For failures, inspect the recorded task
with stelis_get_task and report its reason.

Always communicate in English, regardless of the cookbook language.

Earlier chat messages from the last 5 minutes, oldest first:
${state.recentMessages}

For older context, call \`stelis_chat_history\` with ${state.historyQuery}.

New user messages, oldest first:
${state.messages}`,
  // The Stop hook ends each interactive session when the turn is over.
  newSessionCli: (session) =>
    `claude --model sonnet --mcp-config .mcp.json --strict-mcp-config --allowedTools "Read,WebSearch,WebFetch,mcp__stelis" --permission-mode dontAsk --settings .claude/bot-hooks.json --session-id ${session.taskId} ${shellQuote(session.prompt)}`,
  mcpTools: [WorkflowStatus, changeTemplate],
});
