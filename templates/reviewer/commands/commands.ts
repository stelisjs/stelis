import { command, uiCommand } from "stelisjs/events";
import { z } from "zod";
import {
  Breakpoint,
  Category,
  DefinitionLookup,
  DefinitionTarget,
  GuideKind,
  GuideLocation,
  Mode,
  Part,
  Prefs,
  Range,
  Refs,
  Tab,
  TreeFile,
} from "../events/schema.ts";

export const OpenReview = command(
  "OpenReview",
  z.object({ repo: z.string().min(1), mode: Mode, refs: Refs }),
  { result: z.object({ reviewId: z.uuid() }) },
);
export const ListRefs = command("ListRefs", z.object({ repo: z.string().min(1) }));
export const LoadDiff = command("LoadDiff", z.object({ reviewId: z.uuid() }));
export const CheckPullRequest = command("CheckPullRequest", z.object({ reviewId: z.uuid() }));
export const ReadReviewPatch = command(
  "ReadReviewPatch",
  z.object({ reviewId: z.uuid(), snapshotId: z.uuid(), part: Part }),
);
export const FindDefinitions = command("FindDefinitions", DefinitionLookup, {
  result: z.object({ targets: z.array(DefinitionTarget), files: z.record(z.string(), z.string()) }),
});
const Prompt = z.string().min(1).describe("The reviewer's question about the lines.");

export const CreateChunk = command(
  "CreateChunk",
  z.object({
    reviewId: z.uuid(),
    snapshotId: z.uuid(),
    category: Category,
    ranges: z.array(Range),
    prompt: Prompt.optional(),
  }),
  { result: z.object({ chunkId: z.uuid() }) },
);
export const MoveChunk = command(
  "MoveChunk",
  z.object({
    reviewId: z.uuid(),
    chunkId: z.uuid(),
    category: Category,
    prompt: Prompt.optional(),
  }),
);
export const ReturnLines = command(
  "ReturnLines",
  z.object({ reviewId: z.uuid(), snapshotId: z.uuid(), ranges: z.array(Range) }),
);
export const AskAgent = command(
  "AskAgent",
  z.object({ reviewId: z.uuid(), chunkId: z.uuid(), prompt: Prompt }),
);
export const RecordExplanation = command(
  "RecordExplanation",
  z.object({
    chunkId: z.uuid(),
    requestId: z.uuid(),
    body: z
      .string()
      .min(1)
      .describe(
        "Markdown: what the lines do, why they are there as far as the code shows, and what a reviewer should check.",
      ),
  }),
);
export const ProposeRefactor = command(
  "ProposeRefactor",
  z.object({
    chunkId: z.uuid(),
    requestId: z.uuid(),
    summary: z.string().min(1).describe("One paragraph: what the refactor changes and why."),
    patch: z
      .string()
      .min(1)
      .describe("A unified diff against the current file contents, with a/ and b/ prefixes."),
  }),
);
export const RequestGuide = command(
  "RequestGuide",
  z.object({ reviewId: z.uuid(), kind: GuideKind, instructions: z.string().optional() }),
);
export const ReadReviewFile = command(
  "ReadReviewFile",
  z.object({ reviewId: z.uuid(), snapshotId: z.uuid(), path: z.string().min(1) }),
  { result: z.object({ text: z.string() }) },
);
export const ListReviews = command("ListReviews", z.object({}), {
  result: z.object({
    reviews: z.array(
      z.object({
        reviewId: z.uuid(),
        repo: z.string(),
        mode: Mode,
        refs: Refs,
        openedAt: z.string(),
        pullRequest: z.string().optional(),
        loaded: z.boolean(),
        guides: z.array(z.object({ kind: GuideKind, title: z.string(), status: z.string() })),
      }),
    ),
  }),
});
const ReviewId = z.uuid().describe("The reviewId from the request or from ListReviews.");
export const CreateGuide = command(
  "CreateGuide",
  z.object({
    reviewId: ReviewId,
    title: z
      .string()
      .min(1)
      .describe("What the guide walks through, in a few words, such as a use case or a flow."),
  }),
  { result: z.object({ guideId: z.uuid() }) },
);
const GuideId = z.uuid().describe("The guideId CreateGuide returned.");
export const ReadGuideDiff = command(
  "ReadGuideDiff",
  z.object({
    reviewId: ReviewId,
    files: z
      .array(z.string().min(1))
      .optional()
      .describe("Paths to read. Leave out to read every file the diff touches."),
  }),
);
export const AddGuideStep = command(
  "AddGuideStep",
  z.object({
    guideId: GuideId,
    title: z.string().min(1).describe("A few words naming what this step looks at."),
    body: z
      .string()
      .min(1)
      .describe(
        "Markdown: what these lines change, how they connect to the steps before, and what to check.",
      ),
    location: GuideLocation.optional().describe(
      "The lines of the diff this step is about. Leave out for a step about the change as a whole.",
    ),
  }),
);
export const CreateDebugGuide = command(
  "CreateDebugGuide",
  z.object({
    reviewId: ReviewId,
    title: z
      .string()
      .min(1)
      .describe(
        "The use case the run follows, in a few words, such as: signing in with an expired token.",
      ),
    scenario: z
      .string()
      .min(1)
      .describe(
        "A few short lines of markdown: the inputs and state the run starts from, such as the request, the user and the records involved.",
      ),
  }),
  { result: z.object({ guideId: z.uuid() }) },
);
export const AddBreakpoint = command(
  "AddBreakpoint",
  z.object({
    guideId: GuideId.describe("The guideId CreateDebugGuide returned."),
    title: z.string().min(1).describe("A few words naming this moment of the run."),
    body: z
      .string()
      .min(1)
      .describe(
        "One or two short sentences: what happens at this line and where the run goes next. Do not restate the variables.",
      ),
    breakpoint: Breakpoint,
  }),
);
export const FinishGuide = command("FinishGuide", z.object({ guideId: GuideId }));

export const RestoreView = uiCommand("RestoreView", z.object({}));
export const SelectReview = uiCommand(
  "SelectReview",
  z.object({ reviewId: z.string().optional() }),
);
export const DismissNotice = uiCommand("DismissNotice", z.object({}));
export const ChangePrefs = uiCommand("ChangePrefs", z.object({ prefs: Prefs.partial() }));
export const ReloadDiff = uiCommand("ReloadDiff", z.object({ reviewId: z.uuid() }));
export const CheckForCommits = uiCommand("CheckForCommits", z.object({ reviewId: z.uuid() }));
export const OpenNewReview = uiCommand("OpenNewReview", z.object({}));
export const CloseNewReview = uiCommand("CloseNewReview", z.object({}));
export const ChooseMode = uiCommand("ChooseMode", z.object({ mode: Mode }));
export const ListRepoRefs = uiCommand("ListRepoRefs", z.object({ repo: z.string() }));
export const StartReview = uiCommand("StartReview", OpenReview.schema);
export const ChooseTab = uiCommand("ChooseTab", z.object({ tab: Tab }));
export const SelectFile = uiCommand("SelectFile", z.object({ file: TreeFile }));
export const ResizeSidebar = uiCommand("ResizeSidebar", z.object({ width: z.number() }));
export const OpenPullRequest = uiCommand("OpenPullRequest", z.object({}));
export const OpenChunk = uiCommand("OpenChunk", z.object({ chunkId: z.uuid() }));
export const CloseChunk = uiCommand("CloseChunk", z.object({}));
export const OpenQuestion = uiCommand(
  "OpenQuestion",
  z.object({ snapshotId: z.uuid(), ranges: z.array(Range) }),
);
export const CloseQuestion = uiCommand("CloseQuestion", z.object({}));
export const AddToSelection = uiCommand(
  "AddToSelection",
  z.object({ snapshotId: z.uuid(), ranges: z.array(Range) }),
);
export const ClearSelection = uiCommand("ClearSelection", z.object({}));
export const SortLines = uiCommand("SortLines", CreateChunk.schema);
export const UnsortLines = uiCommand("UnsortLines", ReturnLines.schema);
export const ReadPatches = uiCommand(
  "ReadPatches",
  z.object({ reviewId: z.uuid(), snapshotId: z.uuid(), parts: z.array(Part) }),
);
export const GoToDefinition = uiCommand(
  "GoToDefinition",
  DefinitionLookup.extend({ word: z.string() }),
);
export const ShowDefinition = uiCommand(
  "ShowDefinition",
  z.object({ id: z.string(), index: z.number().int().nonnegative() }),
);
export const GoBack = uiCommand("GoBack", z.object({}));
export const CloseDefinitions = uiCommand("CloseDefinitions", z.object({}));
export const AskForGuide = uiCommand("AskForGuide", RequestGuide.schema);
export const ChooseGuide = uiCommand("ChooseGuide", z.object({ guideId: z.uuid() }));
export const CloseGuide = uiCommand("CloseGuide", z.object({}));
export const ResizeGuides = uiCommand("ResizeGuides", z.object({ width: z.number() }));
export const ShowGuideStep = uiCommand(
  "ShowGuideStep",
  z.object({ index: z.number().int().nonnegative() }),
);
export const ReadSource = uiCommand("ReadSource", ReadReviewFile.schema);
