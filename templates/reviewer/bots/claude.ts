import { shellQuote, type BotConfig, type BotSession, type BotTool } from "stelisjs";
import { z } from "zod";

export const claudeSettings = {
  model: z
    .enum(["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5", "claude-fable-5-1"])
    .default("claude-opus-5-5")
    .meta({ title: "Model" }),
  effort: z
    .enum(["low", "medium", "high", "xhigh", "max"])
    .default("medium")
    .meta({ title: "Effort" }),
};

type ClaudeSettings = BotConfig<typeof claudeSettings>;

export function claudeCommand(
  session: BotSession,
  { model, effort }: ClaudeSettings,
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
    `claude --model ${model} --effort ${effort} --mcp-config .mcp.json --strict-mcp-config`,
    ...(repos.length ? [`--add-dir ${repos.map(shellQuote).join(" ")}`] : []),
    `--allowedTools ${shellQuote(allowed.join(","))} --permission-mode auto`,
    "--settings .claude/bot-hooks.json",
    resume === undefined ? `--session-id ${session.runId}` : `--resume ${resume}`,
    shellQuote(session.prompt),
  ].join(" ");
}

const reopenTerminal = (session: BotSession, _state: unknown, { model }: ClaudeSettings) =>
  `claude --model ${model} --resume ${session.sessions[0] ?? session.runId}`;

export function claudeSession(tools: readonly BotTool[]) {
  const command =
    (resume: boolean) =>
    (session: BotSession, { repos }: { repos: readonly string[] }, config: ClaudeSettings) =>
      claudeCommand(
        session,
        config,
        { repos, tools },
        resume ? (session.sessions[0] ?? session.runId) : undefined,
      );
  return {
    configurable: claudeSettings,
    newSession: command(false),
    reopenSession: { withinMs: 5 * 60_000, command: command(true) },
    reopenTerminal,
    mcpTools: tools,
  };
}
