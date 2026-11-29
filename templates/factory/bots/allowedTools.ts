import type { BotSession } from "stelisjs";

export const allowedTools = ({ cwd }: BotSession) => [
  "Agent(web-fetch)",
  "WebFetch",
  "WebSearch",
  "Bash(curl:*)",
  ...(cwd === undefined ? [] : ["Bash(git:*)"]),
];
