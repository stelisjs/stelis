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
const ChangeLanguage = command("ChangeLanguage", z.object({ language: z.string() }));
const changeLanguage = defineHandler({
  trigger: ChangeLanguage,
  async handler({ payload }, { emit }) {
    await emit(LanguageChanged.create(payload));
  },
});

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
  },
});

const echo = defineBot({
  id: "echo",
  name: "echo",
  newSessionPrompt: "You echo.",
  state: ({ history }) => ({ history: history() }),
  newSession: ({ chatId, message }, { history }) =>
    `stelis say --chat ${chatId} ${shellQuote(`${history.length}: ${message.content}`)}`,
  mcpTools: [rebaseFlow],
});

const resumer = defineBot({
  id: "resumer",
  name: "resumer",
  newSession: ({ chatId, runId }) => `stelis say --chat ${chatId} ${shellQuote(`first ${runId}`)}`,
  reopenSession: {
    withinMs: 5 * 60_000,
    command: ({ chatId, sessions, message }) =>
      `stelis say --chat ${chatId} ${shellQuote(`resumed ${sessions[0]}: ${message.content}`)}`,
  },
});

const waiter = defineBot({
  id: "waiter",
  name: "waiter",
  newSession: ({ chatId, message }) =>
    `next=$(stelis say --chat ${chatId} --wait ${shellQuote(`got ${message.content}`)}) && ` +
    `stelis say --chat ${chatId} "then $next"`,
});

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

const finisher = defineBot({
  id: "finisher",
  name: "finisher",
  newSession: ({ message }) =>
    `stelis say ${shellQuote(`bye ${message.content}`)} && stelis end-session && sleep 600`,
});

export const attachmentReader = defineBot({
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
  commands: { Rebase, SaveBranch, ChangeLanguage },
  handlers: [saveBranch, changeLanguage],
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
