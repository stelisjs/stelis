import { RotateCcw, X } from "lucide-react";
import type { Request } from "../../../events/projection.ts";
import type { Range } from "../../../events/schema.ts";
import { chunkLabel, StatusDot } from "../shared/ChunkControls.tsx";
import { Markdown } from "../shared/Markdown.tsx";
import {
  acceptOthers,
  definitionLookup,
  fileKey,
  findFile,
  parsePatch,
  rangesPatch,
  type PatchFile,
} from "../shared/patch-model.ts";
import { useTheme, type ResolvedTheme } from "../shared/theme.ts";
import type { ChunkView } from "../store/chunks.ts";
import { currentReview, patchFiles } from "../store/selectors.ts";
import { useCommands, useStore } from "../store/store.ts";
import { DiffView } from "./DiffView.tsx";

function PatchFiles({ patch, theme }: { patch: string; theme: ResolvedTheme }) {
  return parsePatch("diff", patch)
    .filter((file) => file.hunks.length > 0)
    .map((file) => (
      <figure key={file.path} className="patch-file">
        <figcaption className="file-path">{file.path}</figcaption>
        <DiffView file={file} theme={theme} fit />
      </figure>
    ));
}

function ChunkFile({
  ranges,
  files,
  stale,
  theme,
}: {
  ranges: readonly Range[];
  files: readonly PatchFile[];
  stale: boolean;
  theme: ResolvedTheme;
}) {
  const reviewId = useStore((state) => state.app.reviewId);
  const snapshotId = useStore((state) => currentReview(state)?.snapshot?.snapshotId);
  const { GoToDefinition } = useCommands();
  const { part, file: path } = ranges[0]!;
  const whole = stale ? undefined : findFile(files, part, path);
  if (!whole) {
    return <PatchFiles patch={rangesPatch(ranges)} theme={theme} />;
  }
  return (
    <figure className="patch-file">
      <figcaption className="file-path">{path}</figcaption>
      <DiffView
        file={acceptOthers([whole], ranges)[0]!}
        theme={theme}
        hideUnchanged
        fit
        onDefinition={(side, click) =>
          reviewId &&
          snapshotId &&
          GoToDefinition({ ...definitionLookup(whole, side), ...click, reviewId, snapshotId })
        }
      />
    </figure>
  );
}

function RequestBody({
  request,
  theme,
  onRetry,
}: {
  request: Request;
  theme: ResolvedTheme;
  onRetry?: () => void;
}) {
  if (request.status === "requested") {
    return <p className="muted">Waiting for the agent…</p>;
  }
  if (request.status === "running") {
    return <p className="muted">The agent is reading the code…</p>;
  }
  if (request.status === "failed") {
    return (
      <div className="request-failed">
        <p role="alert">{request.reason ?? "The session failed."}</p>
        {onRetry && (
          <button onClick={onRetry}>
            <RotateCcw size={14} /> Retry
          </button>
        )}
      </div>
    );
  }
  return (
    <>
      {request.body && <Markdown text={request.body} />}
      {request.summary && <Markdown text={request.summary} />}
      {request.patch && <PatchFiles patch={request.patch} theme={theme} />}
    </>
  );
}

function Question({ request }: { request: Request }) {
  return <p className="question-text">{request.prompt}</p>;
}

function byFile(ranges: readonly Range[]): Range[][] {
  const groups = new Map<string, Range[]>();
  for (const range of ranges) {
    const key = fileKey(range.part, range.file);
    groups.set(key, [...(groups.get(key) ?? []), range]);
  }
  return [...groups.values()];
}

export function ChunkPane({ view }: { view: ChunkView }) {
  const theme = useTheme().resolved;
  const { chunk } = view;
  const reviewId = useStore((state) => state.app.reviewId);
  const { files } = useStore(patchFiles);
  const { AskAgent, CloseChunk } = useCommands();
  const latest = chunk.requests.at(-1);
  const earlier = chunk.requests.slice(0, -1).reverse();
  const onRetry = () =>
    reviewId && latest && AskAgent({ reviewId, chunkId: chunk.chunkId, prompt: latest.prompt });
  return (
    <section className="chunk-pane">
      <header className="chunk-header">
        <StatusDot status={view.status} />
        <strong>{chunkLabel(chunk)}</strong>
        {view.stale && <span className="badge stale">stale</span>}
        <button
          className="icon-button close"
          onClick={CloseChunk}
          aria-label="Close chunk"
          title="Close"
        >
          <X size={16} />
        </button>
      </header>
      <div className="chunk-columns">
        <div className="chunk-lines">
          {byFile(chunk.ranges).map((ranges) => (
            <ChunkFile
              key={fileKey(ranges[0]!.part, ranges[0]!.file)}
              ranges={ranges}
              files={files}
              stale={view.stale}
              theme={theme}
            />
          ))}
        </div>
        <div className="chunk-answer">
          {latest ? (
            <>
              <Question request={latest} />
              <RequestBody request={latest} theme={theme} onRetry={onRetry} />
            </>
          ) : (
            <p className="muted">Nothing has been asked about these lines.</p>
          )}
          {earlier.length > 0 && (
            <div className="earlier">
              {earlier.map((request) => (
                <details key={request.requestId}>
                  <summary>
                    <StatusDot status={request.status} /> Earlier question
                  </summary>
                  <Question request={request} />
                  <RequestBody request={request} theme={theme} />
                </details>
              ))}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
