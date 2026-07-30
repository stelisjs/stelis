// `orchid ask`: the questions a session cannot answer itself, posed as one form
// and waited on in place.

import { CliError, request, resolveBaseUrl } from "./shared.js";
import { pollOutcome, reportOutcome } from "./wait.js";

export interface AskOptions {
  task?: string;
  // One `--q <key>=<question>` per question, in the order given.
  q?: string[];
  server?: string;
}

const USAGE = 'orchid ask --task <id> --q <key>="question" [--q <key>="question" ...]';

// The ask exists from the moment the server answers, but the board it is waited
// on through folds the dispatch behind that — so the wait entered right here
// gives the fold this long to catch up before calling the ask unknown.
const FOLD_GRACE_MS = 10_000;

export async function ask(options: AskOptions = {}): Promise<void> {
  const taskId = options.task?.trim();
  if (taskId === undefined || taskId === "") throw new CliError(`Usage: ${USAGE}`);
  const questions = parseQuestions(options.q ?? []);

  const baseUrl = await resolveBaseUrl(options.server);
  const dispatched = await request<{ askId: string }>(
    baseUrl,
    `/api/tasks/${encodeURIComponent(taskId)}/ask`,
    { method: "POST", body: { questions } },
  );
  const askId = dispatched?.askId;
  if (askId === undefined) throw new CliError("The server answered the ask with no ask id.");

  // Printed before the wait rather than after it: the ask is dispatched already,
  // so a call that is cut off here is resumed rather than asked again.
  console.log(
    `asked ${askId} — if this call is interrupted, resume it with \`orchid wait ${askId}\`.`,
  );
  reportOutcome(askId, await pollOutcome(baseUrl, askId, { unknownGraceMs: FOLD_GRACE_MS }));
}

/**
 * The questions of one ask, from `--q <key>=<question>` flags. Every question
 * given goes into a single ask, so the human answers one form; a key given twice
 * would silently drop a question, which is a mistake rather than an overwrite.
 */
export function parseQuestions(values: readonly string[]): Record<string, string> {
  if (values.length === 0) {
    throw new CliError(`\`orchid ask\` needs at least one question. Usage: ${USAGE}`);
  }

  const questions: Record<string, string> = {};
  for (const value of values) {
    const separator = value.indexOf("=");
    // Only the first `=` separates: the question itself may contain one.
    const key = separator === -1 ? "" : value.slice(0, separator).trim();
    const question = value.slice(separator + 1).trim();
    if (key === "" || question === "") {
      throw new CliError(
        `--q "${value}" must be <key>="question": a key to answer under, then the question.`,
      );
    }
    if (Object.hasOwn(questions, key)) {
      throw new CliError(`--q "${key}" is given more than once; each question needs its own key.`);
    }
    questions[key] = question;
  }
  return questions;
}
