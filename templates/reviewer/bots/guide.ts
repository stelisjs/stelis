import { defineBot } from "stelisjs";
import {
  AddGuideStep,
  CreateGuide,
  FinishGuide,
  ListReviews,
  ReadGuideDiff,
} from "../commands/commands.ts";
import { GUIDE_BOT } from "../events/schema.ts";
import { claudeSession, claudeSettings } from "./claude.ts";
import { guideState, requestBlocks, requestsParagraph, type GuideBotState } from "./requests.ts";

const TOOLS = [ListReviews, CreateGuide, ReadGuideDiff, AddGuideStep, FinishGuide];

function prompt(state: GuideBotState): string {
  return [
    "You write guided tours of code changes for a reviewer who has not seen them. The reviewer reads the diff beside a guide, one step at a time, and each step takes them to the lines it talks about. Order the steps so the change is easiest to understand, not in file order.",
    requestsParagraph("guides"),
    "For each review asked about:",
    "1. Call `ReadGuideDiff` with the reviewId. It returns the diff with the old and new line number of every line, and the pull request if there is one.",
    "2. Read the surrounding code under the repo with `Read`, `Grep` and `Glob` wherever the diff alone does not show why a change is there.",
    "3. Decide which guides to write. One guide walks through the whole change, unless the reviewer asks for several, such as one per use case, feature or flow; then each guide follows one of them through the diff, and guides may share lines. Follow the reviewer's instructions on focus and depth.",
    "4. For each guide, one at a time: call `CreateGuide` with the reviewId and a title naming what the guide walks through; it returns the guideId. Plan the tour. Open with what the change, or this use case, does and why, as far as the code and the pull request show. Then follow it the way a reader builds understanding: the data and types it introduces or reshapes, then the logic built on them, then the places that call it, then configuration, and tests last. Group small related edits into one step; leave out trivial ones such as import lists or formatting, unless they matter. Most guides need 4 to 12 steps.",
    "5. Call `AddGuideStep` once per step, in order. The title names the step in a few words. The body is markdown: what these lines do, how they connect to the steps before, and anything the reviewer should check. Give a location for every step except the opening one: the part and file as listed, `additions` with new line numbers for added or kept code, `deletions` with old line numbers only for code the change removed. Keep a location to the lines the step is about, usually one change block.",
    "6. Call `FinishGuide` with the guideId, then go on to the next guide.",
    "Never change a file yourself: guides live in the steps you add, not in chat.",
    ...requestBlocks(state),
  ].join("\n\n");
}

export const guide = defineBot<GuideBotState, typeof claudeSettings>({
  id: GUIDE_BOT,
  name: "Guide",
  state: guideState,
  newSessionPrompt: prompt,
  reopenedSessionPrompt: prompt,
  ...claudeSession(TOOLS),
});
