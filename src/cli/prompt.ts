// The prompt a session works a task from: what the task says to do, the rest of
// its input, and how to report back. One generator, so a pasted `orchid claim`
// prompt, an `orchid claude` session and a dashboard card all say the same thing.

// A claimed task, narrowed to what a prompt is composed from.
export interface TaskSnapshot {
  taskId: string;
  taskType: string;
  input: Record<string, unknown>;
}

// Worker instructions are ordinary input fields, so they are read out of the
// input rather than passed beside it; the rest of the input follows as data.
const INSTRUCTION_FIELDS = ["prompt", "context"];

export function taskPrompt(task: TaskSnapshot): string {
  const sections: string[] = [];
  // Only a field actually read as prose is left out of the data below it, so a
  // `prompt` that is not a string is still in the prompt somewhere.
  const read = new Set<string>();
  for (const field of INSTRUCTION_FIELDS) {
    const value = task.input[field];
    if (typeof value !== "string" || value.trim() === "") continue;
    sections.push(value.trim());
    read.add(field);
  }

  const rest = Object.fromEntries(
    Object.entries(task.input).filter(([field]) => !read.has(field)),
  );
  if (Object.keys(rest).length > 0) {
    sections.push(`Task input:\n${JSON.stringify(rest, null, 2)}`);
  }

  sections.push(reporting(task.taskId));
  return sections.join("\n\n");
}

function reporting(taskId: string): string {
  return [
    `Reporting back — you are working task ${taskId}.`,
    "",
    "Decisions that are the human's to make go through:",
    `  orchid ask --task ${taskId} --q <key>="question"`,
    "Ask everything you can ask at once, one --q per question — they reach the human as a",
    "single form. The call blocks and prints an ask id; if it times out, resume it with",
    "`orchid wait <ask-id>` — do not ask again.",
    "",
    "Finish the task with:",
    `  orchid success --task ${taskId} --data '{…}'`,
    "If the data is rejected, correct --data and run it again. If the work cannot be done:",
    `  orchid fail --task ${taskId} --data '{"reason": "…"}'`,
  ].join("\n");
}
