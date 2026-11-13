import { defineUiHandler, type PendingCommand, type UiHandlerContext } from "stelisjs/events";
import { reason, type CommandOutcome } from "stelisjs/react";
import {
  AddToSelection,
  AskForGuide,
  ChangePrefs,
  CheckForCommits,
  CheckPullRequest,
  ChooseGuide,
  ChooseMode,
  ChooseTab,
  ClearSelection,
  CloseChunk,
  CloseDefinitions,
  CloseDebugger,
  CloseGuide,
  CloseNewReview,
  CloseQuestion,
  CreateChunk,
  DismissNotice,
  FindDefinitions,
  GoBack,
  GoToDefinition,
  ListRefs,
  ListRepoRefs,
  LoadDiff,
  OpenChunk,
  OpenDebugger,
  OpenNewReview,
  OpenPullRequest,
  OpenQuestion,
  OpenReview,
  ReadPatches,
  ReadReviewFile,
  ReadReviewPatch,
  ReadSource,
  ReloadDiff,
  RequestGuide,
  ResizeSidebar,
  RestoreView,
  ReturnLines,
  SelectFile,
  SelectReview,
  ShowDefinition,
  ShowGuideStep,
  SortLines,
  StartReview,
  UnsortLines,
} from "../../../commands/commands.ts";
import {
  AskedForGuide,
  AskForGuideFailed,
  AskingForGuide,
  SelectionCleared,
  ChunkClosed,
  ChunkOpened,
  DefinitionFailed,
  DefinitionRequested,
  DefinitionShown,
  DefinitionsClosed,
  DefinitionsFound,
  FileSelected,
  DebuggerClosed,
  DebuggerOpened,
  GuideClosed,
  GuideChosen,
  GuideStepShown,
  LinesSorted,
  LoadRejected,
  LoadRequested,
  ModeChosen,
  NewReviewClosed,
  NewReviewFailed,
  NewReviewOpened,
  NoticeDismissed,
  PatchesFailed,
  PatchesRead,
  PatchesRequested,
  PrefsChanged,
  PullRequestChecked,
  PullRequestOpened,
  QuestionClosed,
  QuestionOpened,
  RangesAdded,
  RefsListed,
  ReviewRequested,
  ReviewSelected,
  SidebarResized,
  SortFailed,
  SortRequested,
  SourceFailed,
  SourceRead,
  SourceRequested,
  TabChosen,
  ViewRestored,
  WentBack,
} from "../../../events/events.ts";
import { gitHubRepo, Prefs, type DefinitionTarget, type RepoRefs } from "../../../events/schema.ts";
import { readHash } from "./location.ts";
import { SIDEBAR_WIDTH } from "./state.ts";

type Outcome = Pick<CommandOutcome, "status" | "reason" | "result">;

const REPO_KEY = "reviewer.repo";
const WIDTH_KEY = "reviewer.sidebarWidth";
const prefKey = (key: string) => `reviewer.${key}`;

async function ask(
  sendCommand: UiHandlerContext["sendCommand"],
  command: PendingCommand,
): Promise<Outcome> {
  return sendCommand(command).catch((error: unknown) => ({
    status: "failed" as const,
    reason: reason(error),
  }));
}

async function select(reviewId: string | undefined, { emit }: UiHandlerContext) {
  if (reviewId && readHash() !== reviewId) {
    window.location.hash = `/${reviewId}`;
  }
  await emit(ReviewSelected.create({ reviewId }));
}

async function reload(reviewId: string, { emit, sendCommand }: UiHandlerContext) {
  await emit(LoadRequested.create({ reviewId }));
  const outcome = await ask(sendCommand, LoadDiff.create({ reviewId }));
  if (outcome.status === "rejected" || outcome.status === "failed") {
    await emit(
      LoadRejected.create({ reviewId, reason: outcome.reason ?? "The diff did not load." }),
    );
  }
}

export const restoreView = defineUiHandler({
  trigger: RestoreView,
  handler: async (_, { emit }) => {
    const prefs = Object.fromEntries(
      Object.entries(Prefs.shape).flatMap(([key, schema]) => {
        const stored = schema.safeParse(localStorage.getItem(prefKey(key)));
        return stored.success ? [[key, stored.data]] : [];
      }),
    );
    await emit(
      ViewRestored.create({
        reviewId: readHash(),
        prefs,
        repo: localStorage.getItem(REPO_KEY) ?? "",
        sidebarWidth: Number(localStorage.getItem(WIDTH_KEY)) || undefined,
      }),
    );
  },
});

export const selectReview = defineUiHandler({
  trigger: SelectReview,
  handler: ({ payload }, context) => select(payload.reviewId, context),
});

export const dismissNotice = defineUiHandler({
  trigger: DismissNotice,
  handler: async (_, { emit }) => {
    await emit(NoticeDismissed.create({}));
  },
});

export const changePrefs = defineUiHandler({
  trigger: ChangePrefs,
  handler: async ({ payload }, { emit }) => {
    for (const [key, value] of Object.entries(payload.prefs)) {
      localStorage.setItem(prefKey(key), value);
    }
    await emit(PrefsChanged.create({ prefs: payload.prefs }));
  },
});

export const reloadDiff = defineUiHandler({
  trigger: ReloadDiff,
  handler: ({ payload }, context) => reload(payload.reviewId, context),
});

export const checkForCommits = defineUiHandler({
  trigger: CheckForCommits,
  handler: async ({ payload }, { emit, sendCommand }) => {
    const outcome = await ask(sendCommand, CheckPullRequest.create(payload));
    const head = outcome.result?.["head"];
    if (outcome.status === "done" && typeof head === "string") {
      await emit(PullRequestChecked.create({ reviewId: payload.reviewId, head }));
    }
  },
});

export const openNewReview = defineUiHandler({
  trigger: OpenNewReview,
  handler: async (_, { emit }) => {
    await emit(NewReviewOpened.create({}));
  },
});

export const closeNewReview = defineUiHandler({
  trigger: CloseNewReview,
  handler: async (_, { emit }) => {
    await emit(NewReviewClosed.create({}));
  },
});

export const chooseMode = defineUiHandler({
  trigger: ChooseMode,
  handler: async ({ payload }, { emit }) => {
    await emit(ModeChosen.create({ mode: payload.mode }));
  },
});

export const listRepoRefs = defineUiHandler({
  trigger: ListRepoRefs,
  handler: async ({ payload }, { emit, sendCommand }) => {
    const { repo } = payload;
    if (!gitHubRepo(repo)) {
      return;
    }
    const outcome = await ask(sendCommand, ListRefs.create({ repo }));
    await emit(
      outcome.status === "done"
        ? RefsListed.create({ refs: outcome.result as RepoRefs })
        : NewReviewFailed.create({
            reason: outcome.reason ?? "Could not read the repository's refs.",
          }),
    );
  },
});

export const startReview = defineUiHandler({
  trigger: StartReview,
  handler: async ({ payload }, context) => {
    localStorage.setItem(REPO_KEY, payload.repo);
    await context.emit(ReviewRequested.create({ repo: payload.repo }));
    const outcome = await ask(context.sendCommand, OpenReview.create(payload));
    const reviewId = outcome.result?.["reviewId"];
    if (outcome.status !== "done" || typeof reviewId !== "string") {
      await context.emit(
        NewReviewFailed.create({ reason: outcome.reason ?? "The review did not open." }),
      );
      return;
    }
    await select(reviewId, context);
    await context.emit(NewReviewClosed.create({}));
    await reload(reviewId, context);
  },
});

export const chooseTab = defineUiHandler({
  trigger: ChooseTab,
  handler: async ({ payload }, { emit }) => {
    await emit(TabChosen.create({ tab: payload.tab }));
  },
});

export const selectFile = defineUiHandler({
  trigger: SelectFile,
  handler: async ({ payload }, { emit }) => {
    await emit(FileSelected.create(payload));
  },
});

export const resizeSidebar = defineUiHandler({
  trigger: ResizeSidebar,
  handler: async ({ payload }, { emit }) => {
    const { min, max } = SIDEBAR_WIDTH;
    const width = Math.round(Math.min(max, Math.max(min, payload.width)));
    localStorage.setItem(WIDTH_KEY, String(width));
    await emit(SidebarResized.create({ width }));
  },
});

export const openPullRequest = defineUiHandler({
  trigger: OpenPullRequest,
  handler: async (_, { emit }) => {
    await emit(PullRequestOpened.create({}));
  },
});

export const openChunk = defineUiHandler({
  trigger: OpenChunk,
  handler: async ({ payload }, { emit }) => {
    await emit(ChunkOpened.create({ chunkId: payload.chunkId }));
  },
});

export const closeChunk = defineUiHandler({
  trigger: CloseChunk,
  handler: async (_, { emit }) => {
    await emit(ChunkClosed.create({}));
  },
});

export const openQuestion = defineUiHandler({
  trigger: OpenQuestion,
  handler: async ({ payload }, { emit }) => {
    await emit(QuestionOpened.create(payload));
  },
});

export const closeQuestion = defineUiHandler({
  trigger: CloseQuestion,
  handler: async (_, { emit }) => {
    await emit(QuestionClosed.create({}));
  },
});

export const addToSelection = defineUiHandler({
  trigger: AddToSelection,
  handler: async ({ payload }, { emit }) => {
    await emit(RangesAdded.create(payload));
  },
});

export const clearSelection = defineUiHandler({
  trigger: ClearSelection,
  handler: async (_, { emit }) => {
    await emit(SelectionCleared.create({}));
  },
});

export const sortLines = defineUiHandler({
  trigger: SortLines,
  handler: async ({ payload }, { emit, sendCommand }) => {
    await emit(SortRequested.create({}));
    const outcome = await ask(sendCommand, CreateChunk.create(payload));
    await emit(
      outcome.status === "done"
        ? LinesSorted.create({})
        : SortFailed.create({ reason: outcome.reason ?? "The chunk was not created." }),
    );
  },
});

export const unsortLines = defineUiHandler({
  trigger: UnsortLines,
  handler: async ({ payload }, { emit, sendCommand }) => {
    await emit(SortRequested.create({}));
    const outcome = await ask(sendCommand, ReturnLines.create(payload));
    await emit(
      outcome.status === "done"
        ? LinesSorted.create({})
        : SortFailed.create({ reason: outcome.reason ?? "The lines did not return to review." }),
    );
  },
});

export const readPatches = defineUiHandler({
  trigger: ReadPatches,
  handler: async ({ payload }, { emit, sendCommand }) => {
    const { reviewId, snapshotId, parts } = payload;
    await emit(PatchesRequested.create({ snapshotId }));
    try {
      const patches = await Promise.all(
        parts.map(async (part) => {
          const outcome = await ask(
            sendCommand,
            ReadReviewPatch.create({ reviewId, snapshotId, part }),
          );
          if (outcome.status !== "done") {
            throw new Error(outcome.reason ?? `Could not read the ${part} patch.`);
          }
          const { patch = "" } = (outcome.result ?? {}) as { patch?: string };
          return { part, patch };
        }),
      );
      await emit(PatchesRead.create({ snapshotId, patches }));
    } catch (error) {
      await emit(PatchesFailed.create({ snapshotId, reason: reason(error) }));
    }
  },
});

export const readSource = defineUiHandler({
  trigger: ReadSource,
  handler: async ({ payload }, { emit, sendCommand }) => {
    const { snapshotId, path } = payload;
    await emit(SourceRequested.create({ snapshotId, path }));
    const outcome = await ask(sendCommand, ReadReviewFile.create(payload));
    const text = outcome.result?.["text"];
    await emit(
      outcome.status === "done" && typeof text === "string"
        ? SourceRead.create({ snapshotId, path, text })
        : SourceFailed.create({
            snapshotId,
            path,
            reason: outcome.reason ?? `Could not read ${path}.`,
          }),
    );
  },
});

export const goToDefinition = defineUiHandler({
  trigger: GoToDefinition,
  handler: async ({ payload }, { emit, sendCommand }) => {
    const id = crypto.randomUUID();
    await emit(DefinitionRequested.create({ id, lookup: payload }));
    const { word, ...lookup } = payload;
    const outcome = await ask(sendCommand, FindDefinitions.create(lookup));
    const { targets = [], files = {} } = (outcome.result ?? {}) as {
      targets?: DefinitionTarget[];
      files?: Record<string, string>;
    };
    if (outcome.status === "done" && targets.length) {
      await emit(DefinitionsFound.create({ id, targets, files }));
      return;
    }
    const reason =
      outcome.status === "done"
        ? `No definition found for ${word}.`
        : (outcome.reason ?? "The definition lookup failed.");
    await emit(DefinitionFailed.create({ id, reason }));
  },
});

export const showDefinition = defineUiHandler({
  trigger: ShowDefinition,
  handler: async ({ payload }, { emit }) => {
    await emit(DefinitionShown.create(payload));
  },
});

export const goBack = defineUiHandler({
  trigger: GoBack,
  handler: async (_, { emit }) => {
    await emit(WentBack.create({}));
  },
});

export const closeDefinitions = defineUiHandler({
  trigger: CloseDefinitions,
  handler: async (_, { emit }) => {
    await emit(DefinitionsClosed.create({}));
  },
});

export const askForGuide = defineUiHandler({
  trigger: AskForGuide,
  handler: async ({ payload }, { emit, sendCommand }) => {
    await emit(AskingForGuide.create({}));
    const outcome = await ask(sendCommand, RequestGuide.create(payload));
    await emit(
      outcome.status === "done"
        ? AskedForGuide.create({})
        : AskForGuideFailed.create({ reason: outcome.reason ?? "The debugger was not asked." }),
    );
  },
});

export const openDebugger = defineUiHandler({
  trigger: OpenDebugger,
  handler: async (_, { emit }) => {
    await emit(DebuggerOpened.create({}));
  },
});

export const closeDebugger = defineUiHandler({
  trigger: CloseDebugger,
  handler: async (_, { emit }) => {
    await emit(DebuggerClosed.create({}));
  },
});

export const chooseGuide = defineUiHandler({
  trigger: ChooseGuide,
  handler: async ({ payload }, { emit }) => {
    await emit(GuideChosen.create(payload));
  },
});

export const closeGuide = defineUiHandler({
  trigger: CloseGuide,
  handler: async (_, { emit }) => {
    await emit(GuideClosed.create({}));
  },
});

export const showGuideStep = defineUiHandler({
  trigger: ShowGuideStep,
  handler: async ({ payload }, { emit }) => {
    await emit(GuideStepShown.create(payload));
  },
});
