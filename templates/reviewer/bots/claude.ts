import { shellQuote, type BotSession, type BotTool } from "stelisjs";

export function claudeCommand(
  session: BotSession,
  { repos, tools }: { repos: readonly string[]; tools: readonly BotTool[] },
  resume?: string,
): string {
  const allowed = [
    "Read",
    "Grep",
    "Glob",
    ...["stelis_say", "stelis_chat_history", ...tools.map((tool) => tool.name)].map(
      (name) => `mcp__stelis__${name}`,
    ),
  ];
  return [
    "claude --model claude-opus-5-5 --effort medium --mcp-config .mcp.json --strict-mcp-config",
    ...(repos.length ? [`--add-dir ${repos.map(shellQuote).join(" ")}`] : []),
    `--allowedTools ${shellQuote(allowed.join(","))} --permission-mode auto`,
    "--settings .claude/bot-hooks.json",
    resume === undefined ? `--session-id ${session.runId}` : `--resume ${resume}`,
    shellQuote(session.prompt),
  ].join(" ");
}

export const reopenTerminal = (session: BotSession) =>
  `claude --model claude-opus-5-5 --resume ${session.sessions[0] ?? session.runId}`;
