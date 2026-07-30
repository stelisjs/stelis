// `orchid answer`: completing an ask with one flag per question, so answering a
// question needs no hand-written JSON.

import { ASK_TASK_TYPE } from "../orchidTasks.js";
import { parseFlags } from "./args.js";
import { formatRows, type TaskView } from "./task-format.js";
import { ApiError, CliError, request, resolveBaseUrl } from "./shared.js";

export interface AnswerOptions {
  server?: string;
}

const USAGE = 'orchid answer <ask-id> --<key> "answer" [--<key> "answer" ...]';

const alreadyAnswered = (askId: string) => `${askId} has already been answered.`;

export async function answer(
  tokens: readonly string[],
  options: AnswerOptions = {},
  // Flag names the command declares, which it takes before a question key could.
  reservedFlags: readonly string[] = [],
): Promise<void> {
  const { positionals, flags } = parseFlags(tokens);
  const [askId, extra] = positionals;
  if (askId === undefined) throw new CliError(`Usage: ${USAGE}`);
  if (extra !== undefined) {
    throw new CliError(`\`orchid answer\` takes one ask id (got "${askId}" and "${extra}").`);
  }

  const baseUrl = await resolveBaseUrl(options.server);
  const questions = await answerableQuestions(baseUrl, askId, reservedFlags);
  const answers = checkedAnswers(askId, questions, flags);

  try {
    await request(baseUrl, `/api/tasks/${encodeURIComponent(askId)}/success`, {
      method: "POST",
      body: { data: { answers } },
    });
  } catch (err) {
    if (err instanceof ApiError && err.code === "task_already_terminal") {
      throw new CliError(alreadyAnswered(askId));
    }
    throw err;
  }

  console.log(`answered ${askId}`);
}

// The questions of an ask that is still open and whose keys this command can
// spell. Fetched before anything is appended, because the completion endpoint is
// generic — it takes whatever record it is handed, so a typo'd key is caught here
// or nowhere.
async function answerableQuestions(
  baseUrl: string,
  askId: string,
  reservedFlags: readonly string[],
): Promise<Record<string, string>> {
  const body = await request<{ tasks: TaskView[] }>(
    baseUrl,
    `/api/tasks?type=${encodeURIComponent(ASK_TASK_TYPE)}`,
  );
  const ask = (body?.tasks ?? []).find((task) => task.taskId === askId);
  if (ask === undefined) {
    throw new CliError(
      `No ask "${askId}". \`orchid answer\` completes an ask; ` +
        `\`orchid tasks --type ${ASK_TASK_TYPE}\` lists the open ones.`,
    );
  }
  if (ask.status === "succeeded") throw new CliError(alreadyAnswered(askId));
  // Completing a task abandons the asks still open against it, so an ask can
  // close without anyone answering it.
  if (ask.status === "failed") {
    throw new CliError(`${askId} is closed: the task that asked it finished first.`);
  }

  const { questions } = ask.input;
  if (!isStringRecord(questions)) throw new CliError(`Ask "${askId}" carries no questions.`);
  // A key commander claims for itself cannot be spelled as a flag, so say so
  // rather than leaving a question that looks answerable and never is.
  const reserved = Object.keys(questions).filter((key) => reservedFlags.includes(key));
  if (reserved.length > 0) {
    throw new CliError(
      `Ask "${askId}" asks ${flagList(reserved)}, which \`orchid answer\` cannot spell. ` +
        `Complete it from a UI, or POST the answers to /api/tasks/${askId}/success.`,
    );
  }
  return questions;
}

// Exactly one answer per question: a key the ask did not ask is a typo, and a
// question left out would be recorded as an answer nobody gave.
function checkedAnswers(
  askId: string,
  questions: Record<string, string>,
  flags: ReadonlyMap<string, string>,
): Record<string, string> {
  const asked = Object.keys(questions);
  const unasked = [...flags.keys()].filter((key) => !Object.hasOwn(questions, key));
  const missing = asked.filter((key) => !flags.has(key));

  if (unasked.length > 0 || missing.length > 0) {
    throw new CliError(
      [
        `Ask "${askId}" cannot be answered as given:`,
        unasked.length > 0 ? `  ${flagList(unasked)} — not asked` : undefined,
        missing.length > 0 ? `  ${flagList(missing)} — no answer given` : undefined,
        "It asks:",
        ...formatRows(asked.map((key) => [`  --${key}`, questions[key]])),
      ]
        .filter((line) => line !== undefined)
        .join("\n"),
    );
  }

  return Object.fromEntries(flags);
}

function flagList(keys: readonly string[]): string {
  return keys.map((key) => `--${key}`).join(", ");
}

function isStringRecord(value: unknown): value is Record<string, string> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.values(value).every((entry) => typeof entry === "string")
  );
}
