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
import { bodyColor } from "./squishmoji/color.js";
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

const STATUS_NOTE = "st:m-0 st:text-[0.8125rem] st:text-muted-foreground";
const BUBBLE =
  "stelis-chat-note-bubble st:grid st:max-w-[35rem] st:min-w-0 st:gap-2 st:rounded-[1.125rem] st:px-3 st:py-1.5 st:text-[0.9375rem] st:leading-[1.375rem]";

export function botColor(author: NoteAuthor): string | undefined {
  return typeof author.avatar === "string"
    ? undefined
    : bodyColor((author.avatar ?? botAvatar(author.bot)).seed);
}

function lightness(hex: string): number {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((at) => {
    const channel = parseInt(hex.slice(at, at + 2), 16) / 255;
    return channel <= 0.04045
      ? channel / 12.92
      : ((channel + 0.055) / 1.055) ** 2.4;
  });
  const l = Math.cbrt(0.4122214708 * r + 0.5363015187 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return 0.2104542553 * l + 0.793617785 * m - 0.0040720453 * s;
}

export function textOn(background: string): string {
  return lightness(background) > WHITE_TEXT_MAX_LIGHTNESS
    ? "var(--stelis-chat-text)"
    : "#fff";
}

const WHITE_TEXT_MAX_LIGHTNESS = 0.72;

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
  color,
  attachments,
  replies,
  notice,
  labels,
  onOpenThread,
}: {
  text: string;
  afterBot: boolean;
  color?: string;
  attachments?: ReactNode;
  replies: number;
  notice?: ReactNode;
  labels: NoteLabels;
  onOpenThread?(): void;
}) {
  return (
    <div
      className={cn(
        "stelis-chat-note st:group/note st:grid st:justify-items-end st:gap-1",
        afterBot && "st:mt-2.5",
      )}
    >
      <div className="st:flex st:max-w-[85%] st:min-w-0 st:items-center st:gap-2">
        <NoteActions text={text} labels={labels} onOpenThread={onOpenThread} />
        <div
          className={cn(
            BUBBLE,
            "st:wrap-anywhere st:whitespace-pre-wrap",
            color === undefined &&
              "st:bg-(--stelis-chat-user-bubble) st:text-white",
          )}
          style={
            color === undefined
              ? undefined
              : {
                  backgroundImage: `linear-gradient(color-mix(in oklab, ${color}, #fff 10%), color-mix(in oklab, ${color}, #000 6%))`,
                  color: textOn(color),
                }
          }
        >
          {text}
          {attachments}
        </div>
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
  onOpenThread,
  children,
}: {
  text: string;
  labels: NoteLabels;
  onOpenThread?(): void;
  children?: ReactNode;
}) {
  if (text.trim() === "" && onOpenThread === undefined && !children) {
    return null;
  }
  return (
    <div className="stelis-chat-note-actions st:flex st:shrink-0 st:gap-0.5 st:text-muted-foreground st:opacity-0 st:transition-opacity st:group-hover/note:opacity-100 st:has-focus-visible:opacity-100 st:has-aria-expanded:opacity-100">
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

export type BotNoteAuthorship = "direct" | { named: boolean; faced: boolean };

export function BotNote({
  author,
  authorship,
  afterUser,
  text,
  tools,
  attachments,
  replies,
  session,
  labels,
  onOpenThread,
}: {
  author: NoteAuthor;
  authorship: BotNoteAuthorship;
  afterUser: boolean;
  text: string;
  tools: readonly ChatEntry[];
  attachments?: ReactNode;
  replies: number;
  session?: BotNoteSession;
  labels: NoteLabels;
  onOpenThread?(): void;
}) {
  const [shown, setShown] = useState(false);
  const options = tools.length > 0 || session !== undefined;
  const group = authorship === "direct" ? undefined : authorship;
  const color = botColor(author);
  return (
    <article
      aria-label={author.title}
      className={cn(
        "stelis-chat-note st:group/note st:grid st:justify-items-start st:gap-1 st:text-foreground",
        group !== undefined && "st:pl-8",
        group?.named === false && "st:-mt-1",
        (group === undefined ? afterUser : group.named) && "st:mt-2.5",
      )}
    >
      {group?.named ? (
        <span
          className="stelis-chat-note-author st:pl-3 st:text-[0.8125rem] st:leading-4"
          style={{
            color:
              color === undefined
                ? "var(--stelis-chat-muted)"
                : `oklch(from ${color} min(l, 0.55) c h)`,
          }}
        >
          {author.title}
        </span>
      ) : null}
      <div className="st:relative st:flex st:max-w-[85%] st:min-w-0 st:items-center st:gap-2">
        {group?.faced ? (
          <BotFace
            bot={author.bot}
            avatar={author.avatar}
            className="stelis-chat-note-face st:absolute st:bottom-0 st:-left-8 st:size-6"
          />
        ) : null}
        <div className={cn(BUBBLE, "st:border st:bg-muted")}>
          <ChatMarkdown text={text} className="st:leading-normal" />
          {attachments}
          {shown ? <UsedTools tools={tools} label={labels.usedTools} /> : null}
        </div>
        <NoteActions text={text} labels={labels} onOpenThread={onOpenThread}>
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
      </div>
      <RepliesButton
        replies={replies}
        labels={labels}
        onOpenThread={onOpenThread}
      />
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
    <div className="stelis-chat-note st:my-2 st:grid st:justify-items-center st:gap-1">
      <p className={cn(STATUS_NOTE, "st:text-center")}>{children}</p>
      {answer}
      {replies > 0 && onOpenThread !== undefined ? (
        <span>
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
    <p className={cn("stelis-chat-status-line", STATUS_NOTE, "st:pl-11")}>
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
