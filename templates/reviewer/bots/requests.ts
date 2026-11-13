import { existsSync } from "node:fs";
import type { BotSessionContext } from "stelisjs";
import { z } from "zod";
import { Part } from "../events/schema.ts";
import { reviewsDir } from "../handlers/reviews.ts";

export const GuideRequest = z.object({
  reviewId: z.string(),
  repo: z.string(),
  pullRequest: z.object({ title: z.string(), body: z.string() }).optional(),
  files: z.array(
    z.object({
      path: z.string().min(1),
      previousPath: z.string().min(1).optional(),
      status: z.enum(["added", "modified", "deleted", "renamed", "binary"]),
      additions: z.number().int().nonnegative(),
      deletions: z.number().int().nonnegative(),
      part: Part,
    }),
  ),
  instructions: z.string().optional(),
});
export type GuideRequest = z.infer<typeof GuideRequest>;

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

export function guideState(session: BotSessionContext) {
  const requests: GuideRequest[] = [];
  const asked: string[] = [];
  for (const { content } of session.getPendingMessages()) {
    const request = parseRequest(content);
    if (request) {
      requests.push(request);
    } else {
      asked.push(content);
    }
  }
  const repos = [...new Set(requests.map((request) => request.repo))];
  return { requests, asked, repos: existsSync(reviewsDir) ? [reviewsDir, ...repos] : repos };
}

export type GuideBotState = ReturnType<typeof guideState>;

export function requestsParagraph(written: string): string {
  return `Requests come two ways. A Request block below names the review, its repo and files, and may carry the reviewer's instructions. A message from the reviewer in their own words names no review: call \`ListReviews\` and pick the review they mean (when they do not say, the most recently opened one that is loaded), and tell them with \`stelis_say\` which one you picked, or ask with \`stelis_say\` when no loaded review fits. A message that asks for something other than ${written} gets a short answer with \`stelis_say\`.`;
}

export function requestBlocks(state: GuideBotState): string[] {
  return [
    ...state.requests.map(requestBlock),
    ...state.asked.map((text) => `## Message from the reviewer\n\n${text}`),
  ];
}
