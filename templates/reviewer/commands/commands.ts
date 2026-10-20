import { command, uiCommand } from "stelisjs/events";
import { z } from "zod";
import {
  Category,
  DefinitionLookup,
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
);
export const ListRefs = command("ListRefs", z.object({ repo: z.string().min(1) }));
export const LoadDiff = command("LoadDiff", z.object({ reviewId: z.uuid() }));
export const ReadReviewPatch = command(
  "ReadReviewPatch",
  z.object({ reviewId: z.uuid(), snapshotId: z.uuid(), part: Part }),
);
export const FindDefinitions = command("FindDefinitions", DefinitionLookup);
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

export const RestoreView = uiCommand("RestoreView", z.object({}));
export const SelectReview = uiCommand(
  "SelectReview",
  z.object({ reviewId: z.string().optional() }),
);
export const DismissNotice = uiCommand("DismissNotice", z.object({}));
export const ChangePrefs = uiCommand("ChangePrefs", z.object({ prefs: Prefs.partial() }));
export const ReloadDiff = uiCommand("ReloadDiff", z.object({ reviewId: z.uuid() }));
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
