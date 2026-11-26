import { cn } from "cn";
import { BotIcon, UserIcon } from "lucide-react";
import {
  useStelisClient,
  type Attachment,
  type ChatEntry,
} from "stelisjs/react";
import { sentAt, timeOf } from "./view.ts";

function File({ chatId, file }: { chatId: string; file: Attachment }) {
  const client = useStelisClient();
  const href = `${client.url}/api/chats/${encodeURIComponent(chatId)}/attachments/${encodeURIComponent(file.attachmentId)}`;
  if (!file.mediaType.startsWith("image/")) {
    return (
      <a
        href={href}
        download={file.filename}
        className="w-fit underline underline-offset-2"
      >
        {file.filename}
      </a>
    );
  }
  return (
    <a href={href} target="_blank" rel="noreferrer" className="w-fit">
      <img
        src={href}
        alt={file.filename}
        loading="lazy"
        className="max-h-60 max-w-full rounded-md object-contain"
      />
    </a>
  );
}

export function ChatNote({
  chatId,
  entry,
}: {
  chatId: string;
  entry: ChatEntry;
}) {
  const developer = entry.from === "user";
  const Icon = developer ? UserIcon : BotIcon;
  const at = sentAt(entry.id);
  return (
    <article className="my-1 flex items-start gap-3 font-sans text-sm text-foreground">
      <span
        role="img"
        aria-label={developer ? "Developer" : "Stelis"}
        className={cn(
          "grid size-8 shrink-0 place-items-center rounded-md",
          developer ? "bg-primary text-primary-foreground" : "bg-foreground/10",
        )}
      >
        <Icon aria-hidden className="size-4" />
      </span>
      <div className="grid min-w-0 flex-1 gap-2 rounded-lg bg-foreground/6 px-3.5 py-2">
        {entry.text && (
          <p className="wrap-anywhere whitespace-pre-wrap">{entry.text}</p>
        )}
        {entry.attachments?.map((file) => (
          <File key={file.attachmentId} chatId={chatId} file={file} />
        ))}
      </div>
      <span className="w-20 shrink-0 pt-2 text-right text-xs text-muted-foreground tabular-nums">
        {at && <time dateTime={at}>{timeOf(at)}</time>}
      </span>
    </article>
  );
}
