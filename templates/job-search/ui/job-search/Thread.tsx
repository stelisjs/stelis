import { Dialog } from "@base-ui/react/dialog";
import {
  CheckIcon,
  CircleCheckIcon,
  CircleXIcon,
  CopyIcon,
  EllipsisIcon,
  LoaderCircleIcon,
  SquareTerminalIcon,
  WrenchIcon,
  XIcon,
} from "lucide-react";
import { useState } from "react";
import { StageMessage, type WorkflowRun } from "stelisjs/events";
import {
  Squishmoji,
  type ChatEntry,
  type ChatSquishmoji,
  type ChatWork,
} from "stelisjs/react";
import {
  APPLICATION_WRITER,
  CV_TAILOR,
  DEDUPLICATOR,
  JOB_RESEARCHER,
  RESEARCHER,
  type ScenarioInfo,
} from "../../events/schema.ts";
import { Button } from "./components/ui/button.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "./components/ui/dropdown-menu.tsx";
import { cn } from "./lib/utils.ts";
import { Markdown } from "./Markdown.tsx";
import { useCommands } from "./store.ts";

const FACES: Record<string, ChatSquishmoji> = {
  [RESEARCHER]: { seed: "search", shape: "lion", expression: "curious" },
  [DEDUPLICATOR]: { seed: "filter", shape: "star", expression: "suspicious" },
  [JOB_RESEARCHER]: { seed: "find", shape: "hexagon", expression: "attentive" },
  [CV_TAILOR]: { seed: "cut", shape: "triangle", expression: "determined" },
  [APPLICATION_WRITER]: { seed: "sage", shape: "octagon", expression: "happy" },
};

export interface Member {
  id: string;
  name: string;
  does: string;
}

export const SEARCH_BOTS: Member[] = [
  { id: RESEARCHER, name: "Researcher", does: "Looks for job ads on the web" },
  {
    id: DEDUPLICATOR,
    name: "Deduplicator",
    does: "Hides the ads that repeat an older one",
  },
];

export const JOB_BOTS: Member[] = [
  {
    id: JOB_RESEARCHER,
    name: "Job researcher",
    does: "Finds out about the company, team and pay",
  },
  { id: CV_TAILOR, name: "CV tailor", does: "Writes a CV for this job" },
  {
    id: APPLICATION_WRITER,
    name: "Application writer",
    does: "Answers the application form",
  },
];

const nameOf = (bot: string) =>
  [...SEARCH_BOTS, ...JOB_BOTS].find(({ id }) => id === bot)?.name ?? bot;

export function BotAvatar({
  bot,
  className,
}: {
  bot: string;
  className?: string;
}) {
  return (
    <Squishmoji
      {...(FACES[bot] ?? { seed: bot, shape: "all", expression: "all" })}
      size="100%"
      className={cn("shrink-0", className ?? "size-6")}
      animOnHover
    />
  );
}

export const sessionPath = (runId: string) =>
  `/sessions/${encodeURIComponent(runId)}`;

export function Members({
  title,
  bots,
  hint,
}: {
  title: string;
  bots: Member[];
  hint: string;
}) {
  return (
    <Dialog.Root>
      <Dialog.Trigger
        aria-label={`${title}: ${bots.map(({ name }) => name).join(", ")}`}
        className="flex cursor-pointer items-center gap-1 rounded-md p-0.5 outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
      >
        {bots.map(({ id }) => (
          <BotAvatar key={id} bot={id} />
        ))}
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-50 bg-black/30" />
        <Dialog.Popup className="fixed top-1/2 left-1/2 z-50 grid w-[26rem] max-w-[calc(100vw-2rem)] -translate-x-1/2 -translate-y-1/2 gap-5 rounded-xl bg-card p-5 text-sm shadow-lg ring-1 ring-foreground/10 outline-none">
          <header className="flex items-start gap-3">
            <div className="grid flex-1 gap-1">
              <Dialog.Title className="font-semibold">{title}</Dialog.Title>
              <Dialog.Description className="text-muted-foreground">
                {hint}
              </Dialog.Description>
            </div>
            <Dialog.Close
              render={
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="Close"
                  className="-mt-1 -mr-1"
                />
              }
            >
              <XIcon />
            </Dialog.Close>
          </header>
          <ul className="grid gap-4">
            {bots.map(({ id, name, does }) => (
              <li key={id} className="flex items-start gap-3">
                <BotAvatar bot={id} className="size-9" />
                <span className="grid gap-0.5 leading-relaxed">
                  <span>
                    {name} <span className="text-muted-foreground">@{id}</span>
                  </span>
                  <span className="text-muted-foreground">{does}</span>
                </span>
              </li>
            ))}
          </ul>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

const ROW = "grid grid-cols-[2rem_minmax(0,1fr)] gap-x-2.5";
const STATUS_NOTE =
  "pl-[2.625rem] font-sans text-[0.8125rem] text-muted-foreground opacity-75";
const SYSTEM_NOTE = `${STATUS_NOTE} my-2`;

function SessionLink({ runId }: { runId: string }) {
  const { WatchSession } = useCommands();
  return (
    <a
      href={sessionPath(runId)}
      className="whitespace-nowrap underline-offset-2 hover:text-foreground hover:underline"
      onClick={(event) => {
        event.preventDefault();
        WatchSession({ runId });
      }}
    >
      <SquareTerminalIcon className="mr-1 inline size-3.5 align-[-0.15em]" />
      claude session
    </a>
  );
}

function StartNote({ bot, started }: { bot: string; started: string }) {
  return (
    <p className={SYSTEM_NOTE}>
      <span className="font-medium">@{bot}</span> {started}
    </p>
  );
}

export function statusRenderer(bot: string) {
  return ({ runId, bot: working = bot }: ChatWork) => (
    <p className={STATUS_NOTE}>
      <span className="shimmer">
        <span className="font-medium">@{working}</span>:
      </span>{" "}
      {runId === undefined ? (
        <span className="shimmer">claude session</span>
      ) : (
        <SessionLink runId={runId} />
      )}{" "}
      <span className="shimmer">in progress…</span>
    </p>
  );
}

const TOOL_ICON = {
  running: LoaderCircleIcon,
  done: CircleCheckIcon,
  failed: CircleXIcon,
};

function UsedTools({ tools }: { tools: ChatEntry[] }) {
  return (
    <ul aria-label="Used tools" className="mt-2 grid gap-1.5 border-l pl-3">
      {tools.map(({ id, text, tool }) => {
        const status = tool?.status ?? "done";
        const Icon = TOOL_ICON[status];
        return (
          <li
            key={id}
            className="flex min-w-0 items-center gap-2 text-[0.8125rem] text-muted-foreground"
          >
            <Icon
              role="img"
              aria-label={status}
              className={cn(
                "size-3.5 shrink-0",
                status === "running" && "animate-spin",
                status === "failed" && "text-destructive",
              )}
            />
            <span className="shrink-0 text-foreground">{tool?.name}</span>
            <span className="truncate">{text}</span>
          </li>
        );
      })}
    </ul>
  );
}

function BotNote({
  entry,
  tools,
  follows,
}: {
  entry: ChatEntry;
  tools: ChatEntry[];
  follows: boolean;
}) {
  const [shown, setShown] = useState(false);
  const [copied, setCopied] = useState(false);
  const { WatchSession } = useCommands();
  const bot = entry.authorId ?? "";
  const name = nameOf(bot);
  const { runId } = entry;
  return (
    <article
      aria-label={name}
      className={cn(
        ROW,
        "group/note relative font-sans text-sm text-foreground",
        follows && "-mt-2",
      )}
    >
      {follows ? <span /> : <BotAvatar bot={bot} className="size-8" />}
      <div className="grid min-w-0 justify-items-start gap-1">
        {!follows && (
          <strong className="text-[0.8125rem] leading-4 font-semibold">
            {name}
          </strong>
        )}
        <div className="max-w-full rounded-2xl rounded-tl-md border bg-card px-3.5 py-2">
          <Markdown text={entry.text} className="leading-normal" />
          {shown && <UsedTools tools={tools} />}
        </div>
      </div>
      <div className="absolute -top-2 right-0 flex gap-0.5 rounded-lg border bg-card p-0.5 opacity-0 shadow-xs transition-opacity group-hover/note:opacity-100 has-focus-visible:opacity-100 has-aria-expanded:opacity-100">
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Copy message"
          title={copied ? "Copied" : "Copy message"}
          onClick={() => {
            void navigator.clipboard?.writeText(entry.text);
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
          }}
        >
          {copied ? <CheckIcon /> : <CopyIcon />}
        </Button>
        {(tools.length > 0 || runId !== undefined) && (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Message options"
                  title="Message options"
                />
              }
            >
              <EllipsisIcon />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-auto min-w-40">
              {tools.length > 0 && (
                <DropdownMenuItem onClick={() => setShown(!shown)}>
                  <WrenchIcon />
                  {shown ? "Hide used tools" : "Used tools"}
                </DropdownMenuItem>
              )}
              {runId !== undefined && (
                <DropdownMenuItem onClick={() => WatchSession({ runId })}>
                  <SquareTerminalIcon />
                  Open claude session
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
    </article>
  );
}

function toolsOf(entries: readonly ChatEntry[], index: number): ChatEntry[] {
  const { runId } = entries[index]!;
  if (runId === undefined) {
    return [];
  }
  const tools: ChatEntry[] = [];
  for (const each of entries.slice(0, index).reverse()) {
    if (each.runId !== runId) {
      continue;
    }
    if (each.from === "bot") {
      break;
    }
    if (each.tool !== undefined) {
      tools.unshift(each);
    }
  }
  return tools;
}

const before = (entries: readonly ChatEntry[], index: number) =>
  entries.slice(0, index).findLast(({ from }) => from !== "tool");

function follows(entries: readonly ChatEntry[], index: number): boolean {
  const previous = before(entries, index);
  return (
    previous?.from === "bot" && previous.authorId === entries[index]!.authorId
  );
}

const lowered = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

export function entryRenderer(
  run: WorkflowRun | undefined,
  scenarios: readonly ScenarioInfo[],
) {
  return (entry: ChatEntry, index: number, entries: readonly ChatEntry[]) => {
    switch (entry.from) {
      case "user":
        return (
          <div
            className={cn(
              "flex justify-end font-sans text-sm",
              before(entries, index)?.from === "bot" && "mt-5",
            )}
          >
            <p className="max-w-[85%] rounded-2xl rounded-br-md bg-primary px-3.5 py-2 wrap-anywhere whitespace-pre-wrap text-primary-foreground">
              {entry.text}
            </p>
          </div>
        );
      case "bot":
        return (
          <BotNote
            entry={entry}
            tools={toolsOf(entries, index)}
            follows={follows(entries, index)}
          />
        );
      case "tool":
        return null;
      case "system": {
        const message = StageMessage.safeParse(entry.data);
        const failed =
          message.success && !message.data.stopped
            ? message.data.reason
            : undefined;
        if (failed !== undefined) {
          return (
            <p className={SYSTEM_NOTE}>
              {lowered(entry.text)}:{" "}
              <span className="whitespace-pre-wrap">{failed}</span>
            </p>
          );
        }
        const step = run?.steps.find(({ stepId }) => stepId === entry.id);
        const started =
          message.success &&
          scenarios
            .find(({ id }) => id === message.data.workflow)
            ?.stages.find(({ stage }) => stage === message.data.stage)?.info
            ?.started;
        if (step?.bot === undefined || !started) {
          return <p className={SYSTEM_NOTE}>{lowered(entry.text)}</p>;
        }
        return <StartNote bot={step.bot} started={started} />;
      }
      default:
        return undefined;
    }
  };
}
