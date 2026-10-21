import { existsSync } from "node:fs";
import { defineBot, type BotSessionContext } from "stelisjs";
import { z } from "zod";
import {
  AddGuideStep,
  CreateGuide,
  FinishGuide,
  ListReviews,
  ReadGuideDiff,
} from "../commands/commands.ts";
import { FileSummary, GUIDE_BOT, Part } from "../events/schema.ts";
import { reviewsDir } from "../handlers/reviews.ts";
import { claudeCommand, reopenTerminal } from "./claude.ts";

const GuideRequest = z.object({
  reviewId: z.string(),
  repo: z.string(),
  pullRequest: z.object({ title: z.string(), body: z.string() }).optional(),
  files: z.array(FileSummary.extend({ part: Part })),
  instructions: z.string().optional(),
});
export type GuideRequest = z.infer<typeof GuideRequest>;

const TOOLS = [ListReviews, CreateGuide, ReadGuideDiff, AddGuideStep, FinishGuide];

function parseRequest(content: string): GuideRequest | undefined {
  try {
    return GuideRequest.safeParse(JSON.parse(content)).data;
  } catch {
    return undefined;
  }
}

function fileLine({
  part,
  path,
  previousPath,
  status,
  additions,
  deletions,
}: GuideRequest["files"][number]) {
  const renamed = previousPath ? ` from ${previousPath}` : "";
  return `- \`${path}\` (part ${part}, ${status}${renamed}, +${additions} −${deletions})`;
}

function requestBlock(request: GuideRequest): string {
  const { pullRequest, instructions } = request;
  return [
    `## Request for review ${request.reviewId}`,
    `reviewId: ${request.reviewId}`,
    `repo: ${request.repo}`,
    ...(instructions ? [`The reviewer's instructions:\n\n${instructions}`] : []),
    ...(pullRequest
      ? [`Pull request: ${pullRequest.title}`, pullRequest.body.trim() || "(no description)"]
      : []),
    "Files:",
    request.files.map(fileLine).join("\n"),
  ].join("\n\n");
}

function guideState(session: BotSessionContext) {
  const messages = session.getPendingMessages();
  const requests = messages
    .map((message) => parseRequest(message.content))
    .filter((request) => request !== undefined);
  const asked = messages
    .filter((message) => !parseRequest(message.content))
    .map((message) => message.content);
  const repos = [...new Set(requests.map((request) => request.repo))];
  return { requests, asked, repos: existsSync(reviewsDir) ? [reviewsDir, ...repos] : repos };
}

type State = ReturnType<typeof guideState>;

function prompt(state: State): string {
  return [
    "You write guided tours of code changes for a reviewer who has not seen them. The reviewer reads the diff beside a guide, one step at a time, and each step takes them to the lines it talks about. Order the steps so the change is easiest to understand, not in file order.",
    "Requests come two ways. A Request block below names the review, its repo and files, and may carry the reviewer's instructions. A message from the reviewer in their own words names no review: call `ListReviews` and pick the review they mean (when they do not say, the most recently opened one that is loaded), and tell them with `stelis_say` which one you picked, or ask with `stelis_say` when no loaded review fits. A message that asks for something other than guides gets a short answer with `stelis_say`.",
    "For each review asked about:",
    "1. Call `ReadGuideDiff` with the reviewId. It returns the diff with the old and new line number of every line, and the pull request if there is one.",
    "2. Read the surrounding code under the repo with `Read`, `Grep` and `Glob` wherever the diff alone does not show why a change is there.",
    "3. Decide which guides to write. One guide walks through the whole change, unless the reviewer asks for several, such as one per use case, feature or flow; then each guide follows one of them through the diff, and guides may share lines. Follow the reviewer's instructions on focus and depth.",
    "4. For each guide, one at a time: call `CreateGuide` with the reviewId and a title naming what the guide walks through; it returns the guideId. Plan the tour. Open with what the change, or this use case, does and why, as far as the code and the pull request show. Then follow it the way a reader builds understanding: the data and types it introduces or reshapes, then the logic built on them, then the places that call it, then configuration, and tests last. Group small related edits into one step; leave out trivial ones such as import lists or formatting, unless they matter. Most guides need 4 to 12 steps.",
    "5. Call `AddGuideStep` once per step, in order. The title names the step in a few words. The body is markdown: what these lines do, how they connect to the steps before, and anything the reviewer should check. Give a location for every step except the opening one: the part and file as listed, `additions` with new line numbers for added or kept code, `deletions` with old line numbers only for code the change removed. Keep a location to the lines the step is about, usually one change block.",
    "6. Call `FinishGuide` with the guideId, then go on to the next guide.",
    "Never change a file yourself: guides live in the steps you add, not in chat.",
    ...state.requests.map(requestBlock),
    ...state.asked.map((text) => `## Message from the reviewer\n\n${text}`),
  ].join("\n\n");
}

export const guide = defineBot<State>({
  id: GUIDE_BOT,
  name: "Guide",
  state: guideState,
  newSessionPrompt: prompt,
  reopenedSessionPrompt: prompt,
  newSession: (session, state) => claudeCommand(session, { repos: state.repos, tools: TOOLS }),
  reopenSession: {
    withinMs: 5 * 60_000,
    command: (session, state) =>
      claudeCommand(
        session,
        { repos: state.repos, tools: TOOLS },
        session.sessions[0] ?? session.runId,
      ),
  },
  reopenTerminal,
  mcpTools: TOOLS,
});
