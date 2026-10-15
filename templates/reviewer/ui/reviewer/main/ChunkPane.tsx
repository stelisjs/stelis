import type { ReactNode } from "react";
import { RotateCcw, X } from "lucide-react";
import type { Request } from "../../../events/projection.ts";
import { kindOf, type Range } from "../../../events/schema.ts";
import { chunkLabel, StatusDot } from "../shared/ChunkControls.tsx";
import { fileKey, parsePatch, rangesPatch } from "../shared/patch-model.ts";
import type { ResolvedTheme } from "../shared/theme.ts";
import type { ChunkView } from "../store/chunks.ts";
import { useReviewer } from "../store/store.ts";
import { DiffView } from "./DiffView.tsx";

function inline(text: string): ReactNode[] {
  return text.split(/(`[^`]+`|\*\*[^*]+\*\*)/g).map((piece, index) => {
    if (piece.startsWith("`") && piece.endsWith("`") && piece.length > 1)
      return <code key={index}>{piece.slice(1, -1)}</code>;
    if (piece.startsWith("**") && piece.endsWith("**") && piece.length > 3)
      return <strong key={index}>{piece.slice(2, -2)}</strong>;
    return piece;
  });
}

type Block =
  | { kind: "code"; text: string }
  | { kind: "heading"; level: number; text: string }
  | { kind: "list"; ordered: boolean; items: string[] }
  | { kind: "paragraph"; text: string };

const LIST_ITEM = /^\s*(?:([-*+])|(\d+)[.)])\s+(.*)$/;

function listBlock(lines: string[], at: number): { block: Block; next: number } {
  const ordered = LIST_ITEM.exec(lines[at]!)![2] !== undefined;
  const items: string[] = [];
  let i = at;
  for (let match = LIST_ITEM.exec(lines[i] ?? ""); match; match = LIST_ITEM.exec(lines[i] ?? "")) {
    items.push(match[3]!);
    i++;
  }
  return { block: { kind: "list", ordered, items }, next: i };
}

function nextBlock(lines: string[], at: number): { block?: Block; next: number } {
  const line = lines[at]!;
  if (line.startsWith("```")) {
    const end = lines.findIndex((candidate, index) => index > at && candidate.startsWith("```"));
    const close = end < 0 ? lines.length : end;
    return {
      block: { kind: "code", text: lines.slice(at + 1, close).join("\n") },
      next: close + 1,
    };
  }
  const heading = /^(#{1,6})\s+(.*)$/.exec(line);
  if (heading)
    return {
      block: { kind: "heading", level: heading[1]!.length, text: heading[2]! },
      next: at + 1,
    };
  if (LIST_ITEM.test(line)) return listBlock(lines, at);
  if (!line.trim()) return { next: at + 1 };
  let i = at;
  while (
    i < lines.length &&
    lines[i]!.trim() &&
    !/^(```|#{1,6}\s)/.test(lines[i]!) &&
    !LIST_ITEM.test(lines[i]!)
  )
    i++;
  return { block: { kind: "paragraph", text: lines.slice(at, i).join(" ") }, next: i };
}

function renderBlock(block: Block, key: number): ReactNode {
  if (block.kind === "code")
    return (
      <pre key={key}>
        <code>{block.text}</code>
      </pre>
    );
  if (block.kind === "heading") {
    const Heading = `h${Math.min(block.level + 2, 6)}` as "h3";
    return <Heading key={key}>{inline(block.text)}</Heading>;
  }
  if (block.kind === "list") {
    const List = block.ordered ? "ol" : "ul";
    return (
      <List key={key}>
        {block.items.map((item, index) => (
          <li key={index}>{inline(item)}</li>
        ))}
      </List>
    );
  }
  return <p key={key}>{inline(block.text)}</p>;
}

export function Markdown({ text }: { text: string }) {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const blocks: Block[] = [];
  for (let i = 0; i < lines.length;) {
    const { block, next } = nextBlock(lines, i);
    if (block) blocks.push(block);
    i = next;
  }
  return <div className="markdown">{blocks.map(renderBlock)}</div>;
}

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

function RequestBody({
  request,
  theme,
  onRetry,
}: {
  request: Request;
  theme: ResolvedTheme;
  onRetry?: () => void;
}) {
  if (request.status === "requested")
    return (
      <p className="muted">
        Waiting for the {request.kind === "explain" ? "explainer" : "refactorer"}…
      </p>
    );
  if (request.status === "running") return <p className="muted">The bot is reading the code…</p>;
  if (request.status === "failed")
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
  if (request.kind === "refactor")
    return (
      <>
        {request.summary && <Markdown text={request.summary} />}
        {request.patch && <PatchFiles patch={request.patch} theme={theme} />}
      </>
    );
  return <Markdown text={request.body ?? ""} />;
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
  const { state, dispatch, run, theme: themes } = useReviewer();
  const theme = themes.resolved;
  const { chunk } = view;
  const { reviewId } = state.app;
  const onClose = () => dispatch({ type: "chunkClosed" });
  const onRetry = () => reviewId && void run.requestExplanation(reviewId, chunk.chunkId);
  const latest = chunk.requests.at(-1);
  const earlier = chunk.requests.slice(0, -1).reverse();
  return (
    <section className="chunk-pane">
      <header className="chunk-header">
        <StatusDot status={view.status} />
        <strong>{chunkLabel(chunk)}</strong>
        <span className="muted">{chunk.category}</span>
        {view.stale && <span className="badge stale">stale</span>}
        <button
          className="icon-button close"
          onClick={onClose}
          aria-label="Close chunk"
          title="Close"
        >
          <X size={16} />
        </button>
      </header>
      <div className="chunk-columns">
        <div className="chunk-lines">
          {byFile(chunk.ranges).map((ranges) => (
            <PatchFiles
              key={fileKey(ranges[0]!.part, ranges[0]!.file)}
              patch={rangesPatch(ranges)}
              theme={theme}
            />
          ))}
        </div>
        <div className="chunk-answer">
          {latest ? (
            <RequestBody request={latest} theme={theme} onRetry={onRetry} />
          ) : (
            <div className="request-failed">
              <p className="muted">No bot has been asked about these lines.</p>
              {kindOf(chunk.category) && (
                <button onClick={onRetry}>
                  <RotateCcw size={14} /> Ask
                </button>
              )}
            </div>
          )}
          {earlier.length > 0 && (
            <div className="earlier">
              {earlier.map((request) => (
                <details key={request.requestId}>
                  <summary>
                    <StatusDot status={request.status} /> Earlier {request.kind}
                  </summary>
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
