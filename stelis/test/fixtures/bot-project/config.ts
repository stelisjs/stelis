import { z } from "zod";
import {
  local,
  command,
  defineBot,
  defineHandler,
  event,
  ExecuteCliCommand,
  shellQuote,
  type StelisConfig,
  channelHandlers,
  executeCliCommandHandler,
  readSessionTitleHandler,
  reopenRunHandler,
  runAgentSessionHandler,
} from "stelisjs";

const Rebase = command("Rebase", z.object({ branch: z.string().min(1) }));
const SaveBranch = command(
  "SaveBranch",
  z.object({ branch: z.string().trim().min(1) }),
);
const saveBranch = defineHandler({
  trigger: SaveBranch,
  async handler({ payload }, { emit }) {
    if (payload.branch === "reject") {
      throw new Error("Branch rejected");
    }
    await emit(Rebased.create(payload));
    return { branch: payload.branch, saved: true };
  },
});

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
const newest = (prompt: string) => newMessages(prompt).at(-1) ?? "";

const directRunner = defineBot({
  id: "directRunner",
  name: "directRunner",
  newSession: ({ prompt }) =>
    `out=$(stelis run SaveBranch --input ${shellQuote(newest(prompt))}) && stelis say "tool: $out"`,
  mcpTools: [SaveBranch],
});
const Rebased = event("Rebased", z.object({ branch: z.string() }));

const rebase = defineHandler({
  trigger: Rebase,
  async handler(sent, { sendCommand, emit }) {
    await sendCommand(ExecuteCliCommand.create({ command: "true" }));
    await emit(Rebased.create({ branch: sent.payload.branch }));
  },
});

const echo = defineBot({
  id: "echo",
  name: "echo",
  instructions: "You echo.",
  maxTurns: 1,
  newSession: ({ channelId, prompt }) => {
    const seen = prompt.split("\n").filter((line) => /^    from:/.test(line));
    return `stelis say --channel ${channelId} ${shellQuote(`${seen.length}: ${newest(prompt)}`)}`;
  },
  mcpTools: [Rebase],
});

const runner = defineBot({
  id: "runner",
  name: "runner",
  newSession: ({ channelId, prompt }) =>
    `out=$(stelis run Rebase --input ${shellQuote(newest(prompt))}) && ` +
    `stelis say --channel ${channelId} "tool: $out"`,
  mcpTools: [Rebase],
});

const sleeper = defineBot({
  id: "sleeper",
  name: "sleeper",
  newSession: "sleep 600",
  mcpTools: [Rebase, SaveBranch],
});

const stubborn = defineBot({
  id: "stubborn",
  name: "stubborn",
  newSession: ({ channelId, prompt }) =>
    `trap '' TERM; stelis say --channel ${channelId} ${shellQuote(
      `got ${newMessages(prompt).join("+")}`,
    )}; sleep 600`,
});

const finisher = defineBot({
  id: "finisher",
  name: "finisher",
  newSession: ({ prompt }) =>
    `stelis say ${shellQuote(`bye ${newest(prompt)}`)} && stelis end-session && sleep 600`,
});

export const attachmentReader = defineBot({
  id: "attachmentReader",
  name: "Attachment reader",
  newSession: ({ prompt }) =>
    `${shellQuote(process.execPath)} ${shellQuote(`${import.meta.dirname}/read-attachments.mjs`)} ${shellQuote(prompt)}`,
});

export default {
  mcp: { tools: [SaveBranch, Rebase] },
  uploads: { dir: process.env.STELIS_UPLOADS_DIR },
  api: local({
    db: process.env.STELIS_DB,
    port: Number(process.env.STELIS_PORT ?? 0),
  }),
  events: { Rebased },
  commands: { Rebase, SaveBranch },
  handlers: [
    executeCliCommandHandler,
    reopenRunHandler,
    runAgentSessionHandler,
    readSessionTitleHandler,
    ...channelHandlers,
    saveBranch,
    rebase,
  ],
  bots: [
    attachmentReader,
    directRunner,
    echo,
    runner,
    sleeper,
    finisher,
    defineBot({
      id: "silent",
      name: "Silent",
      newSession: "stelis end-session && sleep 600",
    }),
    stubborn,
  ],
} satisfies StelisConfig;
