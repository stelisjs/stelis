import {
  CheckIcon,
  CircleCheckIcon,
  CircleXIcon,
  CopyIcon,
  EllipsisIcon,
  LoaderCircleIcon,
  MessageSquareReplyIcon,
  RotateCcwIcon,
  SquareTerminalIcon,
  WrenchIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import type { ChatEntry } from "../core/bots/projections/chat-projection.js";
import { botAvatar, type ChatSquishmoji } from "./chat-bot-avatars.js";
import { ChatMarkdown } from "./chat-markdown.js";
import { Squishmoji } from "./squishmoji/squishmoji.js";
import { Button } from "./ui/button.js";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "./ui/dropdown-menu.js";
import { cn } from "./ui/utils.js";

export interface NoteLabels {
  copyMessage: string;
  copied: string;
  copyFailed: string;
  replyInThread: string;
  messageOptions: string;
  usedTools: string;
  hideUsedTools: string;
  watchSession: string;
  reopenTerminal: string;
  session: string;
  inProgress: string;
  reply: string;
  replies: string;
}

export interface NoteAuthor {
  bot: string;
  title: string;
  avatar?: string | ChatSquishmoji;
}

export const NOTE_ROW =
  "st:grid st:grid-cols-[2rem_minmax(0,1fr)] st:gap-x-2.5";
const STATUS_NOTE =
  "st:m-0 st:pl-[2.625rem] st:text-[0.8125rem] st:text-muted-foreground st:opacity-75";

export function BotFace({
  bot,
  avatar,
  className,
}: {
  bot: string;
  avatar?: string | ChatSquishmoji;
  className?: string;
}) {
  const size = cn("st:shrink-0", className ?? "st:size-6");
  if (typeof avatar === "string") {
    return <img src={avatar} alt="" className={cn(size, "st:rounded-full")} />;
  }
  return (
    <Squishmoji
      {...(avatar ?? botAvatar(bot))}
      size="100%"
      className={size}
      animOnHover
    />
  );
}

export function RepliesButton({
  replies,
  labels,
  onOpenThread,
}: {
  replies: number;
  labels: Pick<NoteLabels, "reply" | "replies">;
  onOpenThread?(): void;
}) {
  return replies > 0 && onOpenThread !== undefined ? (
    <button
      type="button"
      className="st:justify-self-start st:rounded st:text-[0.8125rem] st:font-medium st:text-primary st:underline-offset-2 st:outline-none st:hover:underline st:focus-visible:ring-2 st:focus-visible:ring-ring/50"
      onClick={onOpenThread}
    >
      {`${replies} ${replies === 1 ? labels.reply : labels.replies}`}
    </button>
  ) : null;
}

export function UserNote({
  text,
  afterBot,
  attachments,
  replies,
  notice,
  labels,
  onOpenThread,
}: {
  text: string;
  afterBot: boolean;
  attachments?: ReactNode;
  replies: number;
  notice?: ReactNode;
  labels: NoteLabels;
  onOpenThread?(): void;
}) {
  return (
    <div
      className={cn(
        "stelis-chat-note st:group/note st:relative st:grid st:justify-items-end st:gap-1 st:text-sm",
        afterBot && "st:mt-5",
      )}
    >
      <NoteActions
        text={text}
        labels={labels}
        className="st:left-0"
        onOpenThread={onOpenThread}
      />
      <div className="st:grid st:max-w-[85%] st:gap-2 st:rounded-2xl st:rounded-br-md st:bg-primary st:px-3.5 st:py-2 st:wrap-anywhere st:whitespace-pre-wrap st:text-primary-foreground">
        {text}
        {attachments}
      </div>
      <RepliesButton
        replies={replies}
        labels={labels}
        onOpenThread={onOpenThread}
      />
      {notice}
    </div>
  );
}

const TOOL_ICON = {
  running: LoaderCircleIcon,
  done: CircleCheckIcon,
  failed: CircleXIcon,
};

function UsedTools({
  tools,
  label,
}: {
  tools: readonly ChatEntry[];
  label: string;
}) {
  return (
    <ul
      aria-label={label}
      className="st:mx-0 st:mt-2 st:mb-0 st:grid st:list-none st:gap-1.5 st:border-l st:pl-3"
    >
      {tools.map(({ id, text, tool }) => {
        const status = tool?.status ?? "done";
        const Icon = TOOL_ICON[status];
        return (
          <li
            key={id}
            className="st:flex st:min-w-0 st:items-center st:gap-2 st:text-[0.8125rem] st:text-muted-foreground"
          >
            <Icon
              role="img"
              aria-label={status}
              className={cn(
                "st:size-3.5 st:shrink-0",
                status === "running" && "st:animate-spin",
                status === "failed" && "st:text-destructive",
              )}
            />
            <span className="st:truncate">{text}</span>
          </li>
        );
      })}
    </ul>
  );
}

const COPY_FEEDBACK_MS = 2000;

function CopyButton({ text, labels }: { text: string; labels: NoteLabels }) {
  const [outcome, setOutcome] = useState<"copied" | "failed">();
  useEffect(() => {
    if (outcome === undefined) {
      return;
    }
    const timer = setTimeout(() => setOutcome(undefined), COPY_FEEDBACK_MS);
    return () => clearTimeout(timer);
  }, [outcome]);
  const hint =
    outcome === "copied"
      ? labels.copied
      : outcome === "failed"
        ? labels.copyFailed
        : labels.copyMessage;
  const Mark =
    outcome === "copied" ? CheckIcon : outcome === "failed" ? XIcon : CopyIcon;
  return (
    <>
      <Button
        variant="ghost"
        size="icon-sm"
        type="button"
        aria-label={labels.copyMessage}
        title={hint}
        data-outcome={outcome}
        onClick={() => {
          void navigator.clipboard
            .writeText(text)
            .then(() => setOutcome("copied"))
            .catch(() => setOutcome("failed"));
        }}
      >
        <Mark aria-hidden="true" />
      </Button>
      <span role="status" className="st:sr-only">
        {outcome === undefined ? undefined : hint}
      </span>
    </>
  );
}

function NoteActions({
  text,
  labels,
  className,
  onOpenThread,
  children,
}: {
  text: string;
  labels: NoteLabels;
  className: string;
  onOpenThread?(): void;
  children?: ReactNode;
}) {
  if (text.trim() === "" && onOpenThread === undefined && !children) {
    return null;
  }
  return (
    <div
      className={cn(
        "stelis-chat-note-actions st:absolute st:-top-2 st:z-10 st:flex st:gap-0.5 st:rounded-lg st:border st:bg-card st:p-0.5 st:opacity-0 st:shadow-xs st:transition-opacity st:group-hover/note:opacity-100 st:has-focus-visible:opacity-100 st:has-aria-expanded:opacity-100",
        className,
      )}
    >
      {text.trim() === "" ? null : <CopyButton text={text} labels={labels} />}
      {onOpenThread === undefined ? null : (
        <Button
          variant="ghost"
          size="icon-sm"
          type="button"
          aria-label={labels.replyInThread}
          title={labels.replyInThread}
          onClick={onOpenThread}
        >
          <MessageSquareReplyIcon aria-hidden="true" />
        </Button>
      )}
      {children}
    </div>
  );
}

export interface BotNoteSession {
  live: boolean;
  reopenable: boolean;
  onWatch(trigger: HTMLElement): void;
  onReopen(trigger: HTMLElement): void;
}

export function BotNote({
  author,
  text,
  follows,
  tools,
  attachments,
  replies,
  session,
  labels,
  onOpenThread,
}: {
  author: NoteAuthor;
  text: string;
  follows: boolean;
  tools: readonly ChatEntry[];
  attachments?: ReactNode;
  replies: number;
  session?: BotNoteSession;
  labels: NoteLabels;
  onOpenThread?(): void;
}) {
  const [shown, setShown] = useState(false);
  const options = tools.length > 0 || session !== undefined;
  return (
    <article
      aria-label={author.title}
      className={cn(
        NOTE_ROW,
        "stelis-chat-note st:group/note st:relative st:text-sm st:text-foreground",
        follows && "st:-mt-2",
      )}
    >
      {follows ? (
        <span />
      ) : (
        <BotFace
          bot={author.bot}
          avatar={author.avatar}
          className="st:size-8"
        />
      )}
      <div className="st:grid st:min-w-0 st:justify-items-start st:gap-1">
        {follows ? null : (
          <strong className="st:text-[0.8125rem] st:leading-4 st:font-semibold">
            {author.title}
          </strong>
        )}
        <div className="st:grid st:max-w-full st:gap-2 st:rounded-2xl st:rounded-tl-md st:border st:bg-card st:px-3.5 st:py-2">
          <ChatMarkdown text={text} className="st:leading-normal" />
          {attachments}
          {shown ? <UsedTools tools={tools} label={labels.usedTools} /> : null}
        </div>
        <RepliesButton
          replies={replies}
          labels={labels}
          onOpenThread={onOpenThread}
        />
      </div>
      <NoteActions
        text={text}
        labels={labels}
        className="st:right-0"
        onOpenThread={onOpenThread}
      >
        {options ? (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon-sm"
                  type="button"
                  aria-label={labels.messageOptions}
                  title={labels.messageOptions}
                />
              }
            >
              <EllipsisIcon aria-hidden="true" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {tools.length > 0 ? (
                <DropdownMenuItem onClick={() => setShown(!shown)}>
                  <WrenchIcon aria-hidden="true" />
                  {shown ? labels.hideUsedTools : labels.usedTools}
                </DropdownMenuItem>
              ) : null}
              {session === undefined ? null : session.live ||
                !session.reopenable ? (
                <DropdownMenuItem
                  disabled={!session.live}
                  onClick={(event) => session.onWatch(event.currentTarget)}
                >
                  <SquareTerminalIcon aria-hidden="true" />
                  {labels.watchSession}
                </DropdownMenuItem>
              ) : (
                <DropdownMenuItem
                  onClick={(event) => session.onReopen(event.currentTarget)}
                >
                  <RotateCcwIcon aria-hidden="true" />
                  {labels.reopenTerminal}
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </NoteActions>
    </article>
  );
}

export function SystemNote({
  children,
  answer,
  replies,
  labels,
  onOpenThread,
}: {
  children: ReactNode;
  answer?: ReactNode;
  replies: number;
  labels: NoteLabels;
  onOpenThread?(): void;
}) {
  return (
    <div className="stelis-chat-note st:my-2 st:grid st:gap-1">
      <p className={STATUS_NOTE}>{children}</p>
      {answer === undefined ? null : (
        <div className="st:pl-[2.625rem]">{answer}</div>
      )}
      {replies > 0 && onOpenThread !== undefined ? (
        <span className="st:pl-[2.625rem]">
          <RepliesButton
            replies={replies}
            labels={labels}
            onOpenThread={onOpenThread}
          />
        </span>
      ) : null}
    </div>
  );
}

export function WorkNote({
  author,
  cli,
  activity,
  live,
  labels,
  onWatch,
}: {
  author?: string;
  cli?: string;
  activity?: string;
  live: boolean;
  labels: NoteLabels;
  onWatch?(trigger: HTMLElement): void;
}) {
  const session = cli === undefined ? labels.session : `${cli} session`;
  return (
    <p className={cn("stelis-chat-status-line", STATUS_NOTE)}>
      {author === undefined ? null : (
        <>
          <span className="st:shimmer">
            <span className="st:font-medium">{author}</span>:
          </span>{" "}
        </>
      )}
      {onWatch === undefined ? (
        <span className="st:shimmer">{session}</span>
      ) : (
        <button
          type="button"
          aria-haspopup="dialog"
          disabled={!live}
          className="st:inline st:whitespace-nowrap st:underline-offset-2 st:enabled:hover:text-foreground st:enabled:hover:underline"
          onClick={(event) => onWatch(event.currentTarget)}
        >
          <SquareTerminalIcon
            aria-hidden="true"
            className="st:mr-1 st:inline st:size-3.5 st:align-[-0.15em]"
          />
          {session}
        </button>
      )}{" "}
      <span className="st:shimmer">{activity ?? labels.inProgress}</span>
    </p>
  );
}
