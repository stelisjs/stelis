import { z } from "zod";
import {
  local,
  defineDynamicBotTemplate,
  shellQuote,
  type StelisConfig,
  channelHandlers,
  executeCliCommandHandler,
  readSessionTitleHandler,
  reopenRunHandler,
  runAgentSessionHandler,
} from "stelisjs";

function newMessages(prompt: string): string[] {
  const lines = prompt.split("\n");
  const start = lines.findIndex(
    (line) =>
      line.startsWith("new messages in ") ||
      line.startsWith("you have been mentioned in "),
  );
  const contents: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (!line.startsWith("    ")) {
      break;
    }
    const message = /^    from:\S+ (.*)$/.exec(line);
    if (message) {
      contents.push(message[1]!);
    }
  }
  return contents;
}

const echoTemplate = defineDynamicBotTemplate({
  name: "echo",
  configurable: { prefix: z.string().min(1), suffix: z.string().default("!") },
  newSession: ({ prompt }, config) =>
    `stelis say ${shellQuote(`${config.prefix}: ${newMessages(prompt).join(",")}${config.suffix}`)}`,
});

export default {
  api: local({
    db: process.env.STELIS_DB,
    port: Number(process.env.STELIS_PORT ?? 0),
  }),
  events: {},
  dynamicBotTemplates: [echoTemplate],
  handlers: [
    executeCliCommandHandler,
    reopenRunHandler,
    runAgentSessionHandler,
    readSessionTitleHandler,
    ...channelHandlers,
  ],
} satisfies StelisConfig;
