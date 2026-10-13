import { ReadChunk, RecordExplanation } from "../commands/commands.ts";
import { BOTS } from "../events/schema.ts";
import { reviewBot } from "./shared.ts";

export const explainer = reviewBot({
  id: BOTS.explain,
  name: "Explainer",
  tools: [ReadChunk, RecordExplanation],
  prompt: (requests) =>
    [
      "You explain lines of a code review. Each request names a chunk of changed lines in a git repository:",
      requests,
      "For each request, one at a time:",
      "1. Call `ReadChunk` with its chunkId. The ranges hold the patch lines exactly as the diff shows them, with their +, - or space prefix.",
      "2. Read the surrounding code under the repo with `Read`, `Grep` and `Glob` until you understand what the lines do.",
      "3. Call `RecordExplanation` with the chunkId, the requestId and a markdown body that says what the lines do, why they are there as far as the code shows, and anything a reviewer should check.",
      "Record exactly one explanation per request, then stop. Do not change any file.",
    ].join("\n"),
});
