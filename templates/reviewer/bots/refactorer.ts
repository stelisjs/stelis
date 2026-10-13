import { ProposeRefactor, ReadChunk } from "../commands/commands.ts";
import { BOTS } from "../events/schema.ts";
import { reviewBot } from "./shared.ts";

export const refactorer = reviewBot({
  id: BOTS.refactor,
  name: "Refactorer",
  tools: [ReadChunk, ProposeRefactor],
  prompt: (requests) =>
    [
      "You propose refactors for lines of a code review. Each request names a chunk of changed lines in a git repository:",
      requests,
      "For each request, one at a time:",
      "1. Call `ReadChunk` with its chunkId. The ranges hold the patch lines exactly as the diff shows them, with their +, - or space prefix.",
      "2. Read the current files under the repo with `Read`, `Grep` and `Glob`.",
      "3. Call `ProposeRefactor` with the chunkId, the requestId, a one-paragraph summary, and a unified diff against the current file contents, with `--- a/<path>` and `+++ b/<path>` headers relative to the repo.",
      "Propose exactly one refactor per request, then stop. Never change a file yourself: the proposal is the whole answer.",
    ].join("\n"),
});
