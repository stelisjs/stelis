import { randomUUID } from "node:crypto";
import { defineHandler, type HandlerContext } from "stelisjs";
import {
  AddBreakpoint,
  CreateGuide,
  FinishGuide,
  ListReviews,
  ReadGuideDiff,
  RequestGuide,
} from "../commands/commands.ts";
import { BreakpointAdded, GuideCreated, GuideFinished, GuideRequested } from "../events/events.ts";
import { findGuide, reviewProjection, type Review } from "../events/projection.ts";
import { DEBUGGER_BOT, variablePattern, type Breakpoint } from "../events/schema.ts";
import { parsePatch, type PatchFile, type PatchHunk } from "../ui/reviewer/shared/patch-model.ts";
import { findReview, messageBot } from "./chunks.ts";
import { readPart } from "./reviews.ts";
import { readRunningFile } from "./source.ts";

const CONTEXT = 3;
const MAX_DIFF = 80_000;
const LEGEND =
  "Each line shows its old line number, its new line number and the patch line with its +, - or space prefix. … stands for unchanged lines left out.";

async function readFiles(review: Review): Promise<PatchFile[]> {
  const read = await Promise.all(
    (review.snapshot?.parts ?? []).map(async (part) => parsePatch(part.part, await readPart(part))),
  );
  return read.flat();
}

async function openGuide(getState: HandlerContext["getState"], guideId: string) {
  const found = findGuide(await getState(reviewProjection), guideId);
  if (!found) {
    throw new Error(`There is no guide ${guideId}. Use the guideId you were given.`);
  }
  const { review, guide } = found;
  if (guide.outdated) {
    throw new Error("The code under review changed after this guide was created. Stop.");
  }
  if (guide.status === "done") {
    throw new Error(`Guide ${guideId} is already finished.`);
  }
  return { review, guide, key: { reviewId: review.reviewId, guideId } };
}

function numberedHunk(hunk: PatchHunk, width: number): string[] {
  const { lines } = hunk;
  const kept = lines.map((_, index) =>
    lines
      .slice(Math.max(0, index - CONTEXT), index + CONTEXT + 1)
      .some((line) => line.kind !== "context"),
  );
  const column = (number?: number) => (number === undefined ? "" : String(number)).padStart(width);
  const shown: string[] = [];
  lines.forEach((line, index) => {
    if (kept[index]) {
      shown.push(`${column(line.oldNo)} ${column(line.newNo)} ${line.text}`);
    } else if (shown.at(-1) !== "…") {
      shown.push("…");
    }
  });
  return shown;
}

function numbered(file: PatchFile): string {
  const lines = file.hunks.flatMap((hunk) => hunk.lines);
  const last = lines.reduce((max, line) => Math.max(max, line.oldNo ?? 0, line.newNo ?? 0), 0);
  const width = String(last).length;
  const renamed = file.previousPath ? `, renamed from ${file.previousPath}` : "";
  const body = file.hunks.length
    ? file.hunks.map((hunk) => numberedHunk(hunk, width).join("\n")).join("\n…\n")
    : "(no text changes)";
  return [`## ${file.path} (part ${file.part}${renamed})`, body].join("\n");
}

async function checkBreakpoint(review: Review, { file, line, variables }: Breakpoint) {
  const text = await readRunningFile(review, file);
  const lines = text.split("\n").length;
  if (line > lines) {
    throw new Error(`${file} has ${lines} lines, so there is no line ${line}.`);
  }
  for (const { name } of variables) {
    if (!variablePattern([name]).test(text)) {
      throw new Error(
        `${file} never mentions ${name}. Name variables as the code at the breakpoint writes them.`,
      );
    }
  }
}

async function loadedReview(getState: HandlerContext["getState"], reviewId: string) {
  const review = await findReview(getState, reviewId);
  if (!review.snapshot) {
    throw new Error("Load the diff before asking for a guide.");
  }
  return { review, snapshot: review.snapshot };
}

function pullRequestOf({ pullRequest }: Review) {
  return pullRequest && { title: pullRequest.title, body: pullRequest.body };
}

export const requestGuide = defineHandler({
  trigger: RequestGuide,
  handler: async ({ payload }, { getState, sendCommand, emit }) => {
    const { reviewId } = payload;
    const instructions = payload.instructions?.trim() || undefined;
    const { review, snapshot } = await loadedReview(getState, reviewId);
    const requestId = randomUUID();
    const content = JSON.stringify({
      reviewId,
      repo: review.dir,
      pullRequest: pullRequestOf(review),
      files: snapshot.parts.flatMap(({ part, files }) => files.map((file) => ({ part, ...file }))),
      instructions,
    });
    const { chatId, messageId } = await messageBot(DEBUGGER_BOT, content, sendCommand);
    await emit(
      GuideRequested.create({
        reviewId,
        requestId,
        chatId,
        messageId,
        instructions,
        requestedAt: new Date().toISOString(),
      }),
    );
    return { requestId };
  },
});

export const listReviews = defineHandler({
  trigger: ListReviews,
  handler: async (_, { getState }) => {
    const reviews = Object.values((await getState(reviewProjection)).reviews)
      .sort((a, b) => b.openedAt.localeCompare(a.openedAt))
      .map(({ reviewId, repo, mode, refs, openedAt, pullRequest, snapshot, guides }) => ({
        reviewId,
        repo,
        mode,
        refs,
        openedAt,
        ...(pullRequest && { pullRequest: pullRequest.title }),
        loaded: snapshot !== undefined,
        guides: Object.values(guides).map(({ title, status }) => ({ title, status })),
      }));
    return { reviews };
  },
});

export const createGuide = defineHandler({
  trigger: CreateGuide,
  handler: async ({ payload, runId, correlationId }, { getState, emit }) => {
    if (!runId) {
      throw new Error("CreateGuide starts a guide for the bot session that calls it.");
    }
    const { reviewId, title, scenario } = payload;
    const { snapshot } = await loadedReview(getState, reviewId);
    const guideId = randomUUID();
    await emit(
      GuideCreated.create({
        reviewId,
        guideId,
        snapshotId: snapshot.snapshotId,
        title,
        scenario,
        chatId: correlationId,
        runId,
        createdAt: new Date().toISOString(),
      }),
    );
    return { guideId };
  },
});

export const readGuideDiff = defineHandler({
  trigger: ReadGuideDiff,
  handler: async ({ payload }, { getState }) => {
    const { review } = await loadedReview(getState, payload.reviewId);
    const files = await readFiles(review);
    const missing = payload.files?.filter((path) => !files.some((file) => file.path === path));
    if (missing?.length) {
      throw new Error(`The diff has no file ${missing.join(", ")}.`);
    }
    const asked = payload.files
      ? files.filter((file) => payload.files!.includes(file.path))
      : files;
    const sections: string[] = [];
    const omitted: string[] = [];
    let size = 0;
    for (const file of asked) {
      const section = numbered(file);
      if (sections.length && size + section.length > MAX_DIFF) {
        omitted.push(file.path);
      } else {
        sections.push(section);
        size += section.length;
      }
    }
    return {
      repo: review.dir,
      pullRequest: pullRequestOf(review),
      legend: LEGEND,
      diff: sections.join("\n\n"),
      ...(omitted.length && {
        omitted,
        note: "The diff was too long to read at once. Read the omitted files by passing them in files.",
      }),
    };
  },
});

export const addBreakpoint = defineHandler({
  trigger: AddBreakpoint,
  handler: async ({ payload }, { getState, emit }) => {
    const { guideId, title, body, breakpoint } = payload;
    const { review, key } = await openGuide(getState, guideId);
    await checkBreakpoint(review, breakpoint);
    await emit(BreakpointAdded.create({ ...key, title, body, breakpoint }));
    return { added: title };
  },
});

export const finishGuide = defineHandler({
  trigger: FinishGuide,
  handler: async ({ payload }, { getState, emit }) => {
    const { guide, key } = await openGuide(getState, payload.guideId);
    if (!guide.steps.length) {
      throw new Error("Add the guide's breakpoints before finishing it.");
    }
    await emit(GuideFinished.create(key));
    return { finished: payload.guideId };
  },
});
