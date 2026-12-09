import { z } from "zod";
import {
  local,
  command,
  defineDynamicBotTemplate,
  defineHandler,
  definePlugin,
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

const SaveEntries = command(
  "catalogue.SaveEntries",
  z.object({ entries: z.array(z.string()) }),
);
const catalogue = definePlugin({
  name: "catalogue",
  description: "Lists that bots share and fill",
  events: {},
  commands: { SaveEntries },
  handlers: [
    defineHandler({
      trigger: SaveEntries,
      handler: async ({ payload }) => ({ saved: payload.entries.length }),
    }),
  ],
  mcp: { tools: [SaveEntries] },
});

const listerTemplate = defineDynamicBotTemplate({
  name: "lister",
  configurable: {},
  newSession: ({ mcpTools }) =>
    `echo --allowedTools ${mcpTools.map(({ name }) => `mcp__stelis__${name}`).join(",")} && sleep 600`,
});

export default {
  api: local({
    db: process.env.STELIS_DB,
    port: Number(process.env.STELIS_PORT ?? 0),
  }),
  events: {},
  dynamicBotTemplates: [echoTemplate, listerTemplate],
  plugins: [catalogue],
  handlers: [
    executeCliCommandHandler,
    reopenRunHandler,
    runAgentSessionHandler,
    readSessionTitleHandler,
    ...channelHandlers,
  ],
} satisfies StelisConfig;
