import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  BOT_SESSION_RUN_TYPE,
  Chat,
  ChatMessageReceived,
  ChatMessageSent,
  ChatOpened,
  reason,
  RunFailed,
  RunStarted,
  RunSucceeded,
  useProjection,
  useStelisClient,
  type ChatBot,
  type ChatEntry,
  type CommandOutcome,
  type Envelope,
  type PendingCommand,
} from "stelisjs/react";
import {
  CreateChunk,
  LoadDiff,
  MoveChunk,
  OpenReview,
  ReadReviewPatch,
  RequestExplanation,
} from "../../commands/commands.ts";
import { DiffLoaded, DiffLoadFailed } from "../../events/events.ts";
import { initial, latestRequest, reviews, type Review } from "../../events/projection.ts";
import { BOTS, type Category, type Mode, type Range, type Refs } from "../../events/schema.ts";
import { ChunkPane } from "./ChunkPane.tsx";
import { DiffPane, type DiffStyle, type Unmodified } from "./DiffPane.tsx";
import {
  acceptRanges,
  applyOnly,
  isStale,
  onlyRanges,
  parsePatch,
  withoutRanges,
  type PatchFile,
} from "./patch-model.ts";
import {
  Sidebar,
  summaryStatus,
  TABS,
  type ChunkView,
  type Tab,
  type TreeFile,
} from "./Sidebar.tsx";
import { useStored, useTheme } from "./theme.ts";
import { TopBar } from "./TopBar.tsx";
import "./review.css";

interface Chats {
  entries: Record<string, ChatEntry[]>;
  latest: Record<string, string>;
  running: Record<string, string>;
}
const noChats: Chats = { entries: {}, latest: {}, running: {} };

function append(state: Chats, chatId: string, entry: ChatEntry): Chats {
  const entries = state.entries[chatId];
  if (!entries) return state;
  return { ...state, entries: { ...state.entries, [chatId]: [...entries, entry] } };
}

function chats(state: Chats, event: Envelope): Chats {
  if (ChatOpened.is(event)) {
    const { chatId, bot } = event.payload;
    return {
      ...state,
      entries: { ...state.entries, [chatId]: state.entries[chatId] ?? [] },
      latest: { ...state.latest, [bot]: chatId },
    };
  }
  if (ChatMessageReceived.is(event)) {
    const { chatId, messageId, content, attachments } = event.payload;
    return append(state, chatId, { id: messageId, from: "user", text: content, attachments });
  }
  if (ChatMessageSent.is(event)) {
    const { chatId, messageId, content, notice } = event.payload;
    return append(state, chatId, {
      id: messageId,
      from: "bot",
      text: content,
      notice,
      runId: event.runId,
    });
  }
  if (RunStarted.is(event) && event.payload.runType === BOT_SESSION_RUN_TYPE)
    return {
      ...state,
      running: { ...state.running, [event.payload.runId]: String(event.payload.input["chatId"]) },
    };
  if (RunSucceeded.is(event) || RunFailed.is(event)) {
    const { [event.payload.runId]: chatId, ...running } = state.running;
    if (chatId === undefined) return state;
    const ended = { ...state, running };
    return RunFailed.is(event)
      ? append(ended, chatId, { id: event.id, from: "system", text: "", status: "failed" })
      : ended;
  }
  return state;
}

function useChatBots(): ChatBot[] {
  const { state, catchingUp } = useProjection(chats, noChats);
  return [
    { bot: BOTS.explain, title: "Explainer" },
    { bot: BOTS.refactor, title: "Refactorer" },
  ].map(({ bot, title }) => {
    const chatId = state.latest[bot];
    const active = Object.entries(state.running)
      .filter(([, chat]) => chat === chatId)
      .map(([runId]) => runId);
    return {
      bot,
      title,
      chatId,
      entries: chatId ? (state.entries[chatId] ?? []) : [],
      catchingUp,
      thinking: active.length > 0,
      terminalRunId: active.at(-1),
    };
  });
}

function loadPositions(state: Record<string, number>, event: Envelope): Record<string, number> {
  if (DiffLoaded.is(event) || DiffLoadFailed.is(event))
    return { ...state, [event.payload.reviewId]: event.position };
  return state;
}

function useSend() {
  const client = useStelisClient();
  return async (
    command: PendingCommand,
  ): Promise<CommandOutcome | { status: "failed"; reason: string; result?: undefined }> =>
    await client.send(command, { await: true }).catch((error: unknown) => ({
      status: "failed" as const,
      reason: reason(error),
    }));
}

function useSnapshotFiles(review: Review | undefined) {
  const send = useSend();
  const sendRef = useRef(send);
  useEffect(() => {
    sendRef.current = send;
  });
  const snapshot = review?.snapshot;
  const reviewId = review?.reviewId;
  const [loaded, setLoaded] = useState<{ snapshotId?: string; files: PatchFile[]; error?: string }>(
    { files: [] },
  );
  useEffect(() => {
    if (!snapshot || !reviewId) return;
    let current = true;
    const { snapshotId } = snapshot;
    void Promise.all(
      snapshot.parts.map(async ({ part }) => {
        const outcome = await sendRef.current(
          ReadReviewPatch.create({ reviewId, snapshotId, part }),
        );
        if (outcome.status !== "done")
          throw new Error(outcome.reason ?? `Could not read the ${part} patch.`);
        return parsePatch(part, String(outcome.result?.["patch"] ?? ""));
      }),
    ).then(
      (parts) => current && setLoaded({ snapshotId, files: parts.flat() }),
      (error: unknown) => current && setLoaded({ snapshotId, files: [], error: reason(error) }),
    );
    return () => {
      current = false;
    };
  }, [reviewId, snapshot]);
  const ready = loaded.snapshotId !== undefined && loaded.snapshotId === snapshot?.snapshotId;
  return { ready, files: ready ? loaded.files : [], error: ready ? loaded.error : undefined };
}

function chunkViews(
  review: Review | undefined,
  files: readonly PatchFile[],
  ready: boolean,
): ChunkView[] {
  return Object.values(review?.chunks ?? {}).map((chunk) => ({
    chunk,
    stale: ready && chunk.ranges.some((range) => isStale(files, range)),
    status: latestRequest(chunk)?.status,
  }));
}

function doneRanges(views: readonly ChunkView[]): Range[] {
  return views
    .filter((view) => !view.stale && view.chunk.category === "done")
    .flatMap((view) => view.chunk.ranges);
}

function sortedRanges(views: readonly ChunkView[]): Range[] {
  return views
    .filter((view) => !view.stale && view.chunk.category !== "review")
    .flatMap((view) => view.chunk.ranges);
}

function derive(
  tab: Category,
  files: readonly PatchFile[],
  views: readonly ChunkView[],
): PatchFile[] {
  if (tab === "review") return withoutRanges(files, sortedRanges(views));
  const live = views.filter((view) => !view.stale);
  return onlyRanges(
    files,
    live.filter((view) => view.chunk.category === tab).flatMap((view) => view.chunk.ranges),
  );
}

function treeFiles(review: Review | undefined, files: readonly PatchFile[]): TreeFile[] {
  const working = review?.mode === "working";
  return files.map(({ part, path }) => ({
    part,
    path,
    treePath: working ? `${part}/${path}` : path,
  }));
}

const isFile = (file: PatchFile, selected: TreeFile) =>
  file.part === selected.part && file.path === selected.path;

const readHash = () => /^#\/([0-9a-f-]{36})$/.exec(window.location.hash)?.[1];

function useLoads(send: ReturnType<typeof useSend>) {
  const { state: loads } = useProjection(loadPositions, {});
  const [pending, setPending] = useState<{
    reviewId: string;
    position?: number;
    failure?: string;
  }>();
  const reload = async (reviewId: string) => {
    setPending({ reviewId, position: loads[reviewId] });
    const outcome = await send(LoadDiff.create({ reviewId }));
    if (outcome.status === "rejected" || outcome.status === "failed")
      setPending({
        reviewId,
        position: loads[reviewId],
        failure: outcome.reason ?? "The diff did not load.",
      });
  };
  const status = (reviewId: string | undefined) => {
    const mine = pending && pending.reviewId === reviewId ? pending : undefined;
    return {
      loading: mine !== undefined && !mine.failure && loads[mine.reviewId] === mine.position,
      failure: mine?.failure,
    };
  };
  return { reload, status };
}

function MainPane({
  review,
  ready,
  error,
  children,
}: {
  review?: Review;
  ready: boolean;
  error?: string;
  children: ReactNode;
}) {
  if (!review) return <p className="empty">Open a review: pick a repository with the + button.</p>;
  if (!review.snapshot)
    return (
      <p className="empty">
        {review.loadError ? "The diff did not load." : "Press reload to load the diff."}
      </p>
    );
  if (error)
    return (
      <p className="empty" role="alert">
        {error}
      </p>
    );
  if (!ready) return <p className="empty">Reading the patch…</p>;
  return <>{children}</>;
}

export function App() {
  const { state, catchingUp } = useProjection(reviews, initial);
  const send = useSend();
  const theme = useTheme();
  const bots = useChatBots();
  const { reload, status } = useLoads(send);
  const [diffStyle, setDiffStyle] = useStored<DiffStyle>(
    "diffStyle",
    ["split", "unified"],
    "split",
  );
  const [unmodified, setUnmodified] = useStored<Unmodified>("unmodified", ["show", "hide"], "show");
  const [reviewId, setReviewId] = useState(readHash);
  const [tab, setTab] = useState<Tab>("review");
  const [selected, setSelected] = useState<TreeFile>();
  const [inDone, setInDone] = useState(false);
  const [openChunkId, setOpenChunkId] = useState<string>();
  const [basket, setBasket] = useState<{ snapshotId?: string; ranges: Range[] }>({ ranges: [] });
  const [notice, setNotice] = useState<string>();
  useEffect(() => {
    const read = () => setReviewId(readHash());
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);

  const review = reviewId ? state.reviews[reviewId] : undefined;
  const snapshotId = review?.snapshot?.snapshotId;
  const { ready, files, error } = useSnapshotFiles(review);
  const views = useMemo(() => chunkViews(review, files, ready), [review, files, ready]);
  const derived = useMemo(() => derive(tab, files, views), [tab, files, views]);
  const left = useMemo(() => derive("review", files, views), [files, views]);
  const done = useMemo(() => derive("done", files, views), [files, views]);
  const viewingDone = tab === "review" && inDone;
  const shown = useMemo(() => {
    if (!selected) return [];
    const mine = (list: readonly PatchFile[]) => list.filter((file) => isFile(file, selected));
    if (viewingDone) return mine(done).length ? applyOnly(mine(files), doneRanges(views)) : [];
    if (tab === "review")
      return mine(left).length ? acceptRanges(mine(files), sortedRanges(views)) : [];
    return mine(derived);
  }, [tab, files, views, derived, left, done, selected, viewingDone]);
  const reviewCount = left.length;
  const basketRanges = basket.snapshotId === snapshotId ? basket.ranges : [];
  const inTab = (category: Category) => views.filter((view) => view.chunk.category === category);
  const counts = Object.fromEntries(
    TABS.map(({ id }) => [id, id === "review" ? reviewCount : inTab(id).length]),
  ) as Record<Tab, number>;
  const dots = {
    explain: summaryStatus(inTab("explain")),
    refactor: summaryStatus(inTab("refactor")),
  };
  const openView = views.find((view) => view.chunk.chunkId === openChunkId);
  const load = status(reviewId);
  const sorted = Object.values(state.reviews).sort((a, b) => b.openedAt.localeCompare(a.openedAt));

  const select = (id: string) => {
    window.location.hash = `/${id}`;
    setReviewId(id);
    setSelected(undefined);
    setInDone(false);
    setOpenChunkId(undefined);
  };
  const open = async (repo: string, mode: Mode, refs: Refs) => {
    const outcome = await send(OpenReview.create({ repo, mode, refs }));
    const id = outcome.result?.["reviewId"];
    if (outcome.status !== "done" || typeof id !== "string")
      return outcome.reason ?? "The review did not open.";
    select(id);
    void reload(id);
    return undefined;
  };
  const create = async (category: Category, ranges: Range[]) => {
    if (!review || !snapshotId) return "Load the diff first.";
    const all = [...basketRanges, ...ranges];
    const outcome = await send(
      CreateChunk.create({ reviewId: review.reviewId, snapshotId, category, ranges: all }),
    );
    if (outcome.status !== "done") return outcome.reason ?? "The chunk was not created.";
    setBasket({ ranges: [] });
    return undefined;
  };
  const act = async (command: PendingCommand) => {
    const outcome = await send(command);
    setNotice(
      outcome.status === "done" ? undefined : (outcome.reason ?? "The command was rejected."),
    );
  };
  const move = (chunkId: string, category: Category) => {
    if (review) void act(MoveChunk.create({ reviewId: review.reviewId, chunkId, category }));
  };
  const selectFile = (file: TreeFile, fromDone = false) => {
    setSelected(file);
    setInDone(fromDone);
    setOpenChunkId(undefined);
  };

  if (catchingUp)
    return (
      <p className="loading" role="status">
        Loading reviews…
      </p>
    );
  return (
    <div className="app">
      <TopBar
        reviews={sorted}
        review={review}
        loading={load.loading}
        loadFailure={load.failure}
        diffStyle={diffStyle}
        unmodified={unmodified}
        theme={theme.preference}
        basket={basketRanges.length}
        onSelect={select}
        onOpen={open}
        onReload={() => reviewId && void reload(reviewId)}
        onDiffStyle={setDiffStyle}
        onUnmodified={setUnmodified}
        onTheme={theme.setPreference}
        onClearBasket={() => setBasket({ ranges: [] })}
      />
      {notice && (
        <p className="notice" role="alert">
          {notice}
          <button className="link" onClick={() => setNotice(undefined)}>
            Dismiss
          </button>
        </p>
      )}
      <div className="workspace">
        <Sidebar
          tab={tab}
          onTab={(next) => {
            setTab(next);
            setSelected(undefined);
            setInDone(false);
            setOpenChunkId(undefined);
          }}
          counts={counts}
          dots={dots}
          files={treeFiles(review, derived)}
          done={treeFiles(review, done)}
          chunks={inTab(tab)}
          selected={selected}
          inDone={inDone}
          treeStyles={theme.treeStyles}
          onSelectFile={(file) => selectFile(file)}
          onSelectDone={(file) => selectFile(file, true)}
          onOpenChunk={setOpenChunkId}
          onMove={move}
        />
        <main className="main">
          <MainPane review={review} ready={ready} error={error}>
            {openView ? (
              <ChunkPane
                view={openView}
                theme={theme.resolved}
                onClose={() => setOpenChunkId(undefined)}
                onRetry={() =>
                  review &&
                  void act(
                    RequestExplanation.create({
                      reviewId: review.reviewId,
                      chunkId: openView.chunk.chunkId,
                    }),
                  )
                }
              />
            ) : !selected ? (
              <p className="empty">Select a file in the tree.</p>
            ) : (
              <DiffPane
                key={`${reviewId}:${tab}:${selected.treePath}:${viewingDone}`}
                tab={viewingDone ? "done" : tab}
                file={shown[0]}
                chunks={inTab(viewingDone ? "done" : tab)}
                readOnly={viewingDone}
                diffStyle={diffStyle}
                unmodified={unmodified}
                theme={theme.resolved}
                onAdd={(ranges) => setBasket({ snapshotId, ranges: [...basketRanges, ...ranges] })}
                onCreate={create}
                onOpenChunk={setOpenChunkId}
                onMove={move}
              />
            )}
          </MainPane>
        </main>
      </div>
      <div lang="en">
        <Chat
          bots={bots}
          emptyMessage="Explain and refactor requests show up here as the bots take them."
        />
      </div>
    </div>
  );
}
