import { event, uiEvent } from "stelisjs/events";
import { z } from "zod";
import {
  Category,
  Mode,
  PartPatch,
  PartSnapshot,
  Prefs,
  PullRequest,
  Range,
  Refs,
  RepoRefs,
  DefinitionLookup,
  DefinitionTarget,
  Tab,
  TreeFile,
} from "./schema.ts";

export const ReviewOpened = event(
  "ReviewOpened",
  z.object({
    reviewId: z.uuid(),
    repo: z.string().min(1),
    dir: z.string().min(1),
    mode: Mode,
    refs: Refs,
    openedAt: z.iso.datetime(),
  }),
);
export const DiffLoaded = event(
  "DiffLoaded",
  z.object({
    reviewId: z.uuid(),
    snapshotId: z.uuid(),
    loadedAt: z.iso.datetime(),
    parts: z.array(PartSnapshot).min(1),
  }),
);
export const PullRequestRead = event(
  "PullRequestRead",
  z.object({ reviewId: z.uuid(), pullRequest: PullRequest }),
);
export const DiffLoadFailed = event(
  "DiffLoadFailed",
  z.object({ reviewId: z.uuid(), reason: z.string() }),
);
export const ChunkCreated = event(
  "ChunkCreated",
  z.object({
    reviewId: z.uuid(),
    chunkId: z.uuid(),
    snapshotId: z.uuid(),
    category: Category,
    ranges: z.array(Range).min(1),
  }),
);
export const ChunkMoved = event(
  "ChunkMoved",
  z.object({ reviewId: z.uuid(), chunkId: z.uuid(), category: Category }),
);
export const LinesReturned = event(
  "LinesReturned",
  z.object({ reviewId: z.uuid(), chunkId: z.uuid(), ranges: z.array(Range).min(1) }),
);
export const AgentAsked = event(
  "AgentAsked",
  z.object({
    reviewId: z.uuid(),
    chunkId: z.uuid(),
    requestId: z.uuid(),
    prompt: z.string().min(1),
    chatId: z.string().min(1),
    messageId: z.string().min(1),
    askedAt: z.iso.datetime(),
  }),
);
export const ExplanationRecorded = event(
  "ExplanationRecorded",
  z.object({
    reviewId: z.uuid(),
    chunkId: z.uuid(),
    requestId: z.uuid(),
    body: z.string().min(1),
  }),
);
export const RefactorProposed = event(
  "RefactorProposed",
  z.object({
    reviewId: z.uuid(),
    chunkId: z.uuid(),
    requestId: z.uuid(),
    summary: z.string().min(1),
    patch: z.string().min(1),
  }),
);

export const ViewRestored = uiEvent(
  "ViewRestored",
  z.object({
    reviewId: z.string().optional(),
    prefs: Prefs.partial(),
    repo: z.string(),
    sidebarWidth: z.number().optional(),
  }),
);
export const ReviewSelected = uiEvent(
  "ReviewSelected",
  z.object({ reviewId: z.string().optional() }),
);
export const CommandFailed = uiEvent("CommandFailed", z.object({ reason: z.string() }));
export const NoticeDismissed = uiEvent("NoticeDismissed", z.object({}));
export const PrefsChanged = uiEvent("PrefsChanged", z.object({ prefs: Prefs.partial() }));
export const LoadRequested = uiEvent("LoadRequested", z.object({ reviewId: z.uuid() }));
export const LoadRejected = uiEvent(
  "LoadRejected",
  z.object({ reviewId: z.uuid(), reason: z.string() }),
);
export const NewReviewOpened = uiEvent("NewReviewOpened", z.object({}));
export const NewReviewClosed = uiEvent("NewReviewClosed", z.object({}));
export const ModeChosen = uiEvent("ModeChosen", z.object({ mode: Mode }));
export const RefsListed = uiEvent("RefsListed", z.object({ refs: RepoRefs }));
export const ReviewRequested = uiEvent("ReviewRequested", z.object({ repo: z.string() }));
export const NewReviewFailed = uiEvent("NewReviewFailed", z.object({ reason: z.string() }));
export const TabChosen = uiEvent("TabChosen", z.object({ tab: Tab }));
export const FileSelected = uiEvent("FileSelected", z.object({ file: TreeFile }));
export const SidebarResized = uiEvent("SidebarResized", z.object({ width: z.number() }));
export const PullRequestOpened = uiEvent("PullRequestOpened", z.object({}));
export const ChunkOpened = uiEvent("ChunkOpened", z.object({ chunkId: z.uuid() }));
export const ChunkClosed = uiEvent("ChunkClosed", z.object({}));
export const QuestionOpened = uiEvent(
  "QuestionOpened",
  z.object({ snapshotId: z.uuid(), ranges: z.array(Range) }),
);
export const QuestionClosed = uiEvent("QuestionClosed", z.object({}));
export const RangesAdded = uiEvent(
  "RangesAdded",
  z.object({ snapshotId: z.uuid(), ranges: z.array(Range) }),
);
export const SelectionCleared = uiEvent("SelectionCleared", z.object({}));
export const SortRequested = uiEvent("SortRequested", z.object({}));
export const LinesSorted = uiEvent("LinesSorted", z.object({}));
export const SortFailed = uiEvent("SortFailed", z.object({ reason: z.string() }));
export const PatchesRequested = uiEvent("PatchesRequested", z.object({ snapshotId: z.uuid() }));
export const PatchesRead = uiEvent(
  "PatchesRead",
  z.object({ snapshotId: z.uuid(), patches: z.array(PartPatch) }),
);
export const PatchesFailed = uiEvent(
  "PatchesFailed",
  z.object({ snapshotId: z.uuid(), reason: z.string() }),
);
export const DefinitionRequested = uiEvent(
  "DefinitionRequested",
  z.object({ id: z.string(), lookup: DefinitionLookup.extend({ word: z.string() }) }),
);
export const DefinitionsFound = uiEvent(
  "DefinitionsFound",
  z.object({
    id: z.string(),
    targets: z.array(DefinitionTarget).min(1),
    files: z.record(z.string(), z.string()),
  }),
);
export const DefinitionShown = uiEvent(
  "DefinitionShown",
  z.object({ id: z.string(), index: z.number().int().nonnegative() }),
);
export const DefinitionFailed = uiEvent(
  "DefinitionFailed",
  z.object({ id: z.string(), reason: z.string() }),
);
export const WentBack = uiEvent("WentBack", z.object({}));
export const DefinitionsClosed = uiEvent("DefinitionsClosed", z.object({}));
