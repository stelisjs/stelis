import { FileTree, useFileTree } from "@pierre/trees/react";
import { CheckIcon, CopyIcon, ExternalLinkIcon } from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import {
  TREE_WIDTH,
  type JobFile,
  type JobFileContent,
} from "../../events/schema.ts";
import { Badge } from "./components/ui/badge.tsx";
import { Button } from "./components/ui/button.tsx";
import { Markdown } from "./Markdown.tsx";
import { useCommands, useStore } from "./store.ts";
import { bytesOf, questionsOf, textOf } from "./view.ts";
import { ANSWERS } from "./Workflow.tsx";

const TREE_STYLE = {
  "--trees-bg-override": "transparent",
  "--trees-fg-override": "var(--foreground)",
  "--trees-fg-muted-override": "var(--muted-foreground)",
  "--trees-bg-muted-override": "var(--muted)",
  "--trees-selected-bg-override": "var(--muted)",
  "--trees-accent-override": "var(--attention)",
  "--trees-border-color-override": "var(--border)",
  height: "20rem",
} as CSSProperties;

const TREE_CSS = `
  [data-item-git-status="added"] {
    --trees-item-git-status-color: var(--trees-fg);
  }
  [data-item-git-status="added"] > [data-item-section="content"] {
    font-weight: 600;
  }
  [data-item-git-status="added"] > [data-item-section="git"] {
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 0;
  }
  [data-item-git-status="added"] > [data-item-section="git"]::after {
    content: "";
    flex: none;
    width: 8px;
    height: 8px;
    border-radius: 999px;
    background: var(--attention);
  }
  [data-item-contains-git-change] > [data-item-section="git"] {
    color: var(--attention);
  }
  [data-item-section="decoration"] {
    flex: none;
    color: var(--trees-fg-muted);
  }
`;

const clamp = (width: number) =>
  Math.min(TREE_WIDTH.max, Math.max(TREE_WIDTH.min, width));

function TreeResizer() {
  const width = useStore((state) => state.treeWidth);
  const { ResizeFileTree } = useCommands();
  const resize = (next: number) => ResizeFileTree({ width: clamp(next) });
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize files"
      aria-valuemin={TREE_WIDTH.min}
      aria-valuemax={TREE_WIDTH.max}
      aria-valuenow={width}
      tabIndex={0}
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        const startX = event.clientX;
        const target = event.currentTarget;
        const move = (moved: PointerEvent) =>
          resize(Math.round(width + moved.clientX - startX));
        target.addEventListener("pointermove", move);
        target.addEventListener(
          "pointerup",
          () => target.removeEventListener("pointermove", move),
          { once: true },
        );
      }}
      onKeyDown={(event) => {
        if (event.key === "ArrowLeft") {
          resize(width - TREE_WIDTH.step);
        }
        if (event.key === "ArrowRight") {
          resize(width + TREE_WIDTH.step);
        }
      }}
      className="group absolute inset-y-0 -right-3 flex w-3 cursor-col-resize touch-none justify-center outline-none"
    >
      <span className="h-full w-px bg-transparent transition-colors group-hover:bg-border group-focus-visible:bg-ring group-active:bg-ring" />
    </div>
  );
}

function JobFileTree({
  paths,
  fresh,
  decorations,
  selected,
  onOpen,
}: {
  paths: string[];
  fresh: string[];
  decorations: Record<string, string>;
  selected: string | undefined;
  onOpen: (path: string) => void;
}) {
  const open = useRef(onOpen);
  open.current = onOpen;
  const gitStatus = fresh.map((path) => ({ path, status: "added" as const }));
  const { model } = useFileTree({
    paths,
    initialExpansion: "open",
    icons: { set: "standard", colored: false },
    unsafeCSS: TREE_CSS,
    initialSelectedPaths: selected === undefined ? [] : [selected],
    gitStatus,
    labels: {
      gitStatusTitles: { added: "New" },
      containsGitStatusTitle: "Has new files",
    },
    renderRowDecoration: ({ item }) => {
      const text = decorations[item.path];
      return text === undefined ? null : { text };
    },
    onSelectionChange: (selection) => {
      const path = selection.at(-1);
      if (path !== undefined && paths.includes(path)) {
        open.current(path);
      }
    },
  });
  const freshKey = fresh.join("|");
  useEffect(() => {
    model.setGitStatus(gitStatus);
  }, [model, freshKey]);
  useEffect(() => {
    for (const path of model.getSelectedPaths()) {
      if (path !== selected) {
        model.getItem(path)?.deselect();
      }
    }
    if (selected !== undefined && !model.getItem(selected)?.isSelected()) {
      model.getItem(selected)?.select();
    }
  }, [model, selected]);
  return (
    <FileTree
      model={model}
      aria-label="Files"
      className="min-w-0"
      style={TREE_STYLE}
    />
  );
}

export function Question({
  number,
  question,
  answer,
}: {
  number: number;
  question: string;
  answer?: string;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <li className="grid gap-2 rounded-xl border p-4">
      <div className="flex items-start gap-3">
        <h4 className="min-w-0 flex-1 text-sm font-medium">
          <span className="mr-1.5 text-muted-foreground tabular-nums">
            {number}.
          </span>
          {question}
        </h4>
        {answer === undefined ? (
          <Badge className="bg-attention/10 text-attention">
            Needs your answer
          </Badge>
        ) : (
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              void navigator.clipboard.writeText(answer);
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            }}
          >
            {copied ? <CheckIcon /> : <CopyIcon />}
            {copied ? "Copied" : "Copy"}
          </Button>
        )}
      </div>
      {answer !== undefined && (
        <p className="leading-relaxed whitespace-pre-wrap">{answer}</p>
      )}
    </li>
  );
}

function useBlobUrl({ content, mediaType }: JobFileContent) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    const made = URL.createObjectURL(
      new Blob([bytesOf(content)], { type: mediaType }),
    );
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [content, mediaType]);
  return url;
}

function FileBody({
  file,
  url,
}: {
  file: JobFileContent;
  url: string | undefined;
}) {
  if (file.path === ANSWERS) {
    return (
      <ol aria-label="Questions" className="grid gap-3">
        {questionsOf(textOf(file.content)).map(({ question, answer }, at) => (
          <Question
            key={`${at}-${question}`}
            number={at + 1}
            question={question}
            {...(answer === undefined ? {} : { answer })}
          />
        ))}
      </ol>
    );
  }
  if (file.mediaType === "text/markdown") {
    return <Markdown text={textOf(file.content)} />;
  }
  if (file.mediaType === "application/pdf") {
    return (
      <iframe
        title={file.path}
        src={url}
        className="h-[75vh] w-full rounded-xl border"
      />
    );
  }
  return (
    <pre className="overflow-x-auto rounded-xl border bg-muted/40 p-4 text-xs leading-relaxed">
      {textOf(file.content)}
    </pre>
  );
}

function FileView({ file }: { file: JobFileContent }) {
  const url = useBlobUrl(file);
  return (
    <section aria-label={file.path} className="grid min-w-0 gap-3">
      <header className="flex justify-end">
        <a
          href={url}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 text-muted-foreground hover:underline"
        >
          Open in a new tab <ExternalLinkIcon className="size-3.5" />
        </a>
      </header>
      <FileBody file={file} url={url} />
    </section>
  );
}

export function Files({
  jobNum,
  files,
  fresh,
  decorations,
  selected,
}: {
  jobNum: number;
  files: JobFile[];
  fresh: string[];
  decorations: Record<string, string>;
  selected: string | undefined;
}) {
  const width = useStore((state) => state.treeWidth);
  const content = useStore((state) =>
    selected === undefined ? undefined : state.contents[jobNum]?.[selected],
  );
  const { OpenJobFile } = useCommands();
  if (files.length === 0) {
    return (
      <p className="pt-1 leading-relaxed text-muted-foreground">
        No files yet. The workflow writes them here.
      </p>
    );
  }
  const paths = files.map(({ path }) => path);
  return (
    <div
      className="grid items-start gap-6"
      style={{ gridTemplateColumns: `${width}px minmax(0, 1fr)` }}
    >
      <div className="relative min-w-0 self-stretch">
        <JobFileTree
          key={[...paths, ...Object.entries(decorations).flat()].join("|")}
          paths={paths}
          fresh={fresh}
          decorations={decorations}
          selected={selected}
          onOpen={(path) => OpenJobFile({ jobNum, path })}
        />
        <TreeResizer />
      </div>
      {selected === undefined ? (
        <p className="pt-1 leading-relaxed text-muted-foreground">
          Select a file to read it.
        </p>
      ) : (
        content !== undefined && <FileView file={content} />
      )}
    </div>
  );
}
