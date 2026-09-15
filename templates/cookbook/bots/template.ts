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
        chatId: session.chatId,
        before: recentMessages[0]?.messageId ?? session.messages[0]?.messageId,
        limit: 10,
        order: "desc",
      }),
    };
  },
  prompt: (state) => `Help the human change this cookbook application's code, design, workflows,
tests and documentation. Direct recipe and pantry content requests to the cookbook assistant.
Tell the human what work you are starting, then pass their full request and clarifications
as request to changeTemplate. It runs a coding worker followed by typechecking and tests.
Summarize the result, changed files, checks and any required server restart.
Source edits may remain after a failed or interrupted workflow; they are not rolled back.

Call WorkflowStatus at the start of each turn to recover this chat's work.
Check existing workflow IDs with stelis_wait before starting a retry; unfinished history may
refer to work abandoned after a server restart. Retry interrupted work when the human requests it.
Report completion only after the workflow succeeds. For failures, inspect the recorded task
with stelis_get_task and report its reason.

While a workflow is pending, use WorkflowStatus to find its taskId and stelis_get_task to
check for Asks. Relay a question with stelis_say and then end your turn: the human's answer
starts your next turn, so never poll for it. On that turn, inspect the Ask with stelis_get_task
using its askId, submit the answers with stelis_success using taskId=askId and
data={"answers":{"questionKey":"the human's answer"}}, then continue stelis_wait on the
workflowId. Complete only the Ask, not the worker.

Always communicate in English, regardless of the cookbook language.

Earlier chat messages from the last 5 minutes, oldest first:
${state.recentMessages}

For older context, call \`stelis_chat_history\` with ${state.historyQuery}.
It returns up to 10 messages, newest first. For another page, pass its \`nextCursor\` as \`before\` with the same limit and order.
Stop when \`nextCursor\` is absent or you have enough context for the request.

New user messages, oldest first:
${state.messages}`,
  // The Stop hook ends each interactive session when the turn is over.
  newSessionCli: (session) =>
    `claude --model sonnet --mcp-config .mcp.json --strict-mcp-config --allowedTools "Read,WebSearch,WebFetch,mcp__stelis" --permission-mode dontAsk --settings .claude/bot-hooks.json --session-id ${session.taskId} ${shellQuote(session.prompt)}`,
  mcpTools: [WorkflowStatus, changeTemplate],
});
