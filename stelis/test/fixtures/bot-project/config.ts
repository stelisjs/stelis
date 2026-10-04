// Bots under a real `stelis start`, worked by shell sessions that speak through
// the real CLI. Port and db come from the environment so the test can bind an
// ephemeral port and its own Postgres.
import { z } from "zod";
import {
  command,
  defineBot,
  defineHandler,
  defineWorkflow,
  event,
  readLastEvent,
  shellQuote,
  type StelisConfig,
} from "stelisjs";

const Rebase = command("Rebase", z.object({ branch: z.string().min(1) }));
const SaveBranch = command("SaveBranch", z.object({ branch: z.string().trim().min(1) }));
const saveBranch = defineHandler({
  trigger: SaveBranch,
  async handler({ payload }, { emit }) {
    if (payload.branch === "reject") throw new Error("Branch rejected");
    await emit(Rebased.create(payload));
    return { branch: payload.branch, saved: true };
  },
});
const directRunner = defineBot({
  id: "directRunner",
  name: "directRunner",
  newSession: ({ message }) =>
    `out=$(stelis run SaveBranch --input ${shellQuote(message.content)}) && stelis say "tool: $out"`,
  mcpTools: [SaveBranch],
});
const Rebased = event("Rebased", z.object({ branch: z.string() }));
const LanguageChanged = event("LanguageChanged", z.object({ language: z.string() }));

const localized = defineBot({
  id: "localized",
  name: "localized",
  state: ({ stelisUrl }) => ({
    language: async () =>
      (await readLastEvent(LanguageChanged, { url: stelisUrl }))?.payload.language ?? "en",
  }),
  newSessionPrompt: ({ language }) => language,
  newSession: ({ chatId }, { language }) => `stelis say --chat ${chatId} ${shellQuote(language)}`,
  reopenSession: {
    withinMs: 5 * 60_000,
    command: ({ chatId }, { language }) => `stelis say --chat ${chatId} ${shellQuote(language)}`,
  },
});

const rebaseFlow = defineWorkflow({
  name: "rebaseFlow",
  trigger: Rebase,
  async handler(rebase, { execute, emit }) {
    await execute({ command: "true" });
    await emit(Rebased.create({ branch: rebase.payload.branch }));
    return { branch: rebase.payload.branch, rebased: true };
  },
});

// Answers each message in a fresh session, prefixed with how many messages the
// chat holds so far, which is what `history()` gives it.
const echo = defineBot({
  id: "echo",
  name: "echo",
  newSessionPrompt: "You echo.",
  state: ({ history }) => ({ history: history() }),
  newSession: ({ chatId, message }, { history }) =>
    `stelis say --chat ${chatId} ${shellQuote(`${history.length}: ${message.content}`)}`,
  mcpTools: [rebaseFlow],
});

// Continues one shell across a chat: the first session announces itself, later
// messages arrive through `reopen`, which names the first session.
const resumer = defineBot({
  id: "resumer",
  name: "resumer",
  newSession: ({ chatId, taskId }) =>
    `stelis say --chat ${chatId} ${shellQuote(`first ${taskId}`)}`,
  reopenSession: {
    withinMs: 5 * 60_000,
    command: ({ chatId, sessions, message }) =>
      `stelis say --chat ${chatId} ${shellQuote(`resumed ${sessions[0]}: ${message.content}`)}`,
  },
});

// Stays up: answers, then waits for the next message and answers that too,
// twice, before exiting.
const waiter = defineBot({
  id: "waiter",
  name: "waiter",
  newSession: ({ chatId, message }) =>
    `next=$(stelis say --chat ${chatId} --wait ${shellQuote(`got ${message.content}`)}) && ` +
    `stelis say --chat ${chatId} "then $next"`,
});

// Runs a tool with the input it is told, then reports the tool's result.
const runner = defineBot({
  id: "runner",
  name: "runner",
  newSession: ({ chatId, message }) =>
    `id=$(stelis run rebaseFlow --input ${shellQuote(message.content)}) && ` +
    `out=$(${shellQuote(process.execPath)} ${shellQuote(`${import.meta.dirname}/wait-workflow.mjs`)} "$id") && ` +
    `stelis say --chat ${chatId} "tool: $out"`,
  mcpTools: [rebaseFlow],
});

const sleeper = defineBot({
  id: "sleeper",
  name: "sleeper",
  newSession: "sleep 600",
  mcpTools: [rebaseFlow, SaveBranch],
});

// Ignores SIGTERM, then answers with every message it was started for, so
// messages arriving while it is being ended pile up for the next session.
const stubborn = defineBot({
  id: "stubborn",
  name: "stubborn",
  newSession: ({ chatId, getPendingMessages }) =>
    `trap '' TERM; stelis say --chat ${chatId} ${shellQuote(
      `got ${getPendingMessages()
        .map((m) => m.content)
        .join("+")}`,
    )}; sleep 600`,
});

// Would stay up forever, like an interactive agent, but says it is done first,
// the way an agent's end-of-turn hook does: chat and session from the environment.
const finisher = defineBot({
  id: "finisher",
  name: "finisher",
  newSession: ({ message }) =>
    `stelis say ${shellQuote(`bye ${message.content}`)} && stelis end-session && sleep 600`,
});

const attachmentReader = defineBot({
  id: "attachmentReader",
  name: "Attachment reader",
  state: (session) => ({
    pending: session.getPendingMessages().toString(),
    history: session.history(),
  }),
  newSessionPrompt: (state) => state.pending,
  newSession: (session, state) => attachmentCommand(session.prompt, state.history, false),
  reopenSession: {
    withinMs: 60_000,
    command: (session, state) => attachmentCommand(session.prompt, state.history, true),
  },
});
function attachmentCommand(prompt: string, history: unknown, reopened: boolean) {
  return `${shellQuote(process.execPath)} ${shellQuote(`${import.meta.dirname}/read-attachments.mjs`)} ${shellQuote(prompt)} ${shellQuote(JSON.stringify(history))} ${reopened}`;
}

export default {
  mcp: { tools: [SaveBranch, rebaseFlow] },
  uploads: { dir: process.env.STELIS_UPLOADS_DIR },
  port: Number(process.env.STELIS_PORT ?? 0),
  db: process.env.DATABASE_URL ?? "postgres://stelis:stelis@localhost:5432/stelis",
  events: { Rebased, LanguageChanged },
  commands: { Rebase, SaveBranch },
  handlers: [saveBranch],
  workflows: [rebaseFlow],
  bots: [
    attachmentReader,
    directRunner,
    echo,
    resumer,
    waiter,
    runner,
    sleeper,
    localized,
    finisher,
    defineBot({ id: "silent", name: "Silent", newSession: "stelis end-session && sleep 600" }),
    stubborn,
  ],
} satisfies StelisConfig;
