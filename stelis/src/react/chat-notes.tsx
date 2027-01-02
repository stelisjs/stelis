import {
  CircleCheckIcon,
  CircleXIcon,
  EllipsisIcon,
  ForwardIcon,
  LoaderCircleIcon,
  ReplyIcon,
  RotateCcwIcon,
  SquareTerminalIcon,
  UserIcon,
  WrenchIcon,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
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
  reply: string;
  inReplyTo: string;
  messageOptions: string;
  usedTools: string;
  hideUsedTools: string;
  watchSession: string;
  reopenTerminal: string;
  session: string;
  inProgress: string;
  topic: string;
  showTopic: string;
  hideTopic: string;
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
  return lightness(background) > WHITE_TEXT_MAX_LIGHTNESS ? "#1c1c1c" : "#fff";
}

const WHITE_TEXT_MAX_LIGHTNESS = 0.75;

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

function Quote({
  text,
  labels,
  onOpen,
}: {
  text: string;
  labels: NoteLabels;
  onOpen(): void;
}) {
  return (
    <button
      type="button"
      aria-label={`${labels.inReplyTo}: ${text}`}
      className="st:m-0 st:max-w-[min(85%,20rem)] st:cursor-pointer st:truncate st:rounded-full st:border st:bg-transparent st:px-3 st:py-1 st:text-[0.8125rem] st:leading-5 st:text-muted-foreground st:hover:bg-muted st:hover:text-foreground"
      onClick={onOpen}
    >
      {text}
    </button>
  );
}

export function UserNote({
  entryId,
  text,
  afterBot,
  color,
  attachments,
  quote,
  forwardedBy,
  notice,
  labels,
  onReply,
}: {
  entryId?: string;
  text: string;
  afterBot: boolean;
  color?: string;
  attachments?: ReactNode;
  quote?: { text: string; onOpen(): void };
  forwardedBy?: string;
  notice?: ReactNode;
  labels: NoteLabels;
  onReply?(): void;
}) {
  return (
    <div
      data-entry-id={entryId}
      className={cn(
        "stelis-chat-note st:group/note st:grid st:justify-items-end st:gap-1",
        afterBot && "st:mt-2.5",
      )}
    >
      {quote === undefined ? null : (
        <Quote text={quote.text} labels={labels} onOpen={quote.onOpen} />
      )}
      {forwardedBy === undefined ? null : (
        <p
          className={cn(
            STATUS_NOTE,
            "stelis-chat-forwarded st:flex st:items-center st:gap-1 st:pr-1 st:text-xs",
          )}
        >
          <ForwardIcon aria-hidden="true" className="st:size-3.5" />
          {forwardedBy}
        </p>
      )}
      <div className="st:flex st:max-w-full st:min-w-0 st:items-center st:gap-2">
        <NoteActions labels={labels} onReply={onReply} />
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

function NoteActions({
  labels,
  onReply,
  children,
}: {
  labels: NoteLabels;
  onReply?(): void;
  children?: ReactNode;
}) {
  if (onReply === undefined && !children) {
    return null;
  }
  return (
    <div className="stelis-chat-note-actions st:flex st:shrink-0 st:gap-0.5 st:text-muted-foreground st:opacity-0 st:transition-opacity st:group-hover/note:opacity-100 st:has-focus-visible:opacity-100 st:has-aria-expanded:opacity-100">
      {onReply === undefined ? null : (
        <Button
          variant="ghost"
          size="icon-sm"
          type="button"
          aria-label={labels.reply}
          title={labels.reply}
          onClick={onReply}
        >
          <ReplyIcon aria-hidden="true" />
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

function NoteOptions({
  tools,
  session,
  shown,
  onToggle,
  labels,
}: {
  tools: readonly ChatEntry[];
  session?: BotNoteSession;
  shown: boolean;
  onToggle(): void;
  labels: NoteLabels;
}) {
  if (tools.length === 0 && session === undefined) {
    return null;
  }
  return (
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
          <DropdownMenuItem onClick={onToggle}>
            <WrenchIcon aria-hidden="true" />
            {shown ? labels.hideUsedTools : labels.usedTools}
          </DropdownMenuItem>
        ) : null}
        {session !== undefined &&
          (session.live || !session.reopenable ? (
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
          ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function BotNote({
  entryId,
  author,
  authorship,
  afterUser,
  text,
  tools,
  attachments,
  session,
  labels,
  onReply,
}: {
  entryId?: string;
  author: NoteAuthor;
  authorship: BotNoteAuthorship;
  afterUser: boolean;
  text: string;
  tools: readonly ChatEntry[];
  attachments?: ReactNode;
  session?: BotNoteSession;
  labels: NoteLabels;
  onReply?(): void;
}) {
  const [shown, setShown] = useState(false);
  const group = authorship === "direct" ? undefined : authorship;
  const color = botColor(author);
  return (
    <article
      data-entry-id={entryId}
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
                : `light-dark(oklch(from ${color} min(l, 0.55) c h), oklch(from ${color} max(l, 0.75) c h))`,
          }}
        >
          {author.title}
        </span>
      ) : null}
      <div className="st:relative st:flex st:max-w-full st:min-w-0 st:items-center st:gap-2">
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
        <NoteActions labels={labels} onReply={onReply}>
          <NoteOptions
            tools={tools}
            session={session}
            shown={shown}
            onToggle={() => setShown(!shown)}
            labels={labels}
          />
        </NoteActions>
      </div>
    </article>
  );
}

export function Comment({
  entryId,
  author,
  name,
  continued,
  queued = false,
  text,
  tools = [],
  attachments,
  quote,
  notice,
  session,
  labels,
  onReply,
}: {
  entryId?: string;
  author?: NoteAuthor;
  name: string;
  continued: boolean;
  queued?: boolean;
  text: string;
  tools?: readonly ChatEntry[];
  attachments?: ReactNode;
  quote?: { text: string; onOpen(): void };
  notice?: ReactNode;
  session?: BotNoteSession;
  labels: NoteLabels;
  onReply?(): void;
}) {
  const [shown, setShown] = useState(false);
  const face = "st:absolute st:top-0 st:left-0 st:size-8";
  return (
    <article
      data-entry-id={entryId}
      aria-label={name}
      className={cn(
        "stelis-chat-note st:group/note st:relative st:grid st:min-w-0 st:grid-cols-[minmax(0,1fr)] st:justify-items-start st:gap-1 st:pl-11 st:text-[0.9375rem] st:leading-[1.375rem] st:text-foreground",
        !continued && "st:mt-3 st:first:mt-0",
      )}
    >
      {continued ? null : (
        <>
          {author === undefined ? (
            <span
              className={cn(
                face,
                "st:grid st:place-items-center st:rounded-full st:bg-muted st:text-muted-foreground",
              )}
            >
              <UserIcon className="st:size-4" aria-hidden="true" />
            </span>
          ) : (
            <BotFace bot={author.bot} avatar={author.avatar} className={face} />
          )}
          <span className="stelis-chat-note-author st:text-[0.8125rem] st:leading-4 st:font-semibold">
            {name}
          </span>
        </>
      )}
      {quote === undefined ? null : (
        <Quote text={quote.text} labels={labels} onOpen={quote.onOpen} />
      )}
      <div
        className={cn(
          "st:grid st:max-w-full st:min-w-0 st:gap-2",
          queued && "st:opacity-60",
        )}
      >
        {author === undefined ? (
          <span className="st:wrap-anywhere st:whitespace-pre-wrap">
            {text}
          </span>
        ) : (
          <ChatMarkdown text={text} className="st:leading-normal" />
        )}
        {attachments}
        {shown ? <UsedTools tools={tools} label={labels.usedTools} /> : null}
      </div>
      {notice}
      <div className="st:absolute st:-top-1.5 st:right-0 st:rounded-md st:bg-background st:opacity-0 st:group-hover/note:opacity-100 st:has-focus-visible:opacity-100 st:has-aria-expanded:opacity-100">
        <NoteActions labels={labels} onReply={onReply}>
          <NoteOptions
            tools={tools}
            session={session}
            shown={shown}
            onToggle={() => setShown(!shown)}
            labels={labels}
          />
        </NoteActions>
      </div>
    </article>
  );
}

export function SystemNote({ children }: { children: ReactNode }) {
  return (
    <div className="stelis-chat-note st:my-2 st:grid st:justify-items-center st:gap-1">
      <p className={cn(STATUS_NOTE, "st:text-center")}>{children}</p>
    </div>
  );
}

export function TopicNote({
  text,
  labels,
}: {
  text: string;
  labels: NoteLabels;
}) {
  const [open, setOpen] = useState(false);
  const [clamped, setClamped] = useState(false);
  const body = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    const element = body.current;
    if (element === null || open) {
      return;
    }
    const measure = () =>
      setClamped(element.scrollHeight > element.clientHeight);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [open, text]);
  return (
    <div
      role="note"
      aria-label={labels.topic}
      className="stelis-chat-note st:mb-2 st:grid st:justify-items-center st:gap-1"
    >
      <p
        ref={body}
        className={cn(
          STATUS_NOTE,
          "st:max-w-[28rem]",
          open ? "st:whitespace-pre-wrap" : "st:line-clamp-2 st:text-center",
        )}
      >
        {text}
      </p>
      {clamped || open ? (
        <button
          type="button"
          aria-expanded={open}
          className="st:m-0 st:cursor-pointer st:border-0 st:bg-transparent st:p-0 st:text-[0.8125rem] st:font-medium st:text-muted-foreground st:underline st:underline-offset-2 st:hover:text-foreground"
          onClick={() => setOpen(!open)}
        >
          {open ? labels.hideTopic : labels.showTopic}
        </button>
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
