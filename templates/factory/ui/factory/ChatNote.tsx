import { cn } from "cn";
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
  const at = sentAt(entry.id);
  return (
    <article
      className={cn(
        "my-1 grid gap-0.5 font-sans text-sm leading-normal text-foreground",
        developer ? "justify-items-end" : "justify-items-start",
      )}
    >
      <div
        className={cn(
          "grid min-w-0 gap-2",
          developer && "max-w-[85%] rounded-2xl border bg-card px-3.5 py-2",
        )}
      >
        {entry.text && (
          <p className="wrap-anywhere whitespace-pre-wrap">{entry.text}</p>
        )}
        {entry.attachments?.map((file) => (
          <File key={file.attachmentId} chatId={chatId} file={file} />
        ))}
      </div>
      {at && (
        <time
          dateTime={at}
          className="text-xs text-muted-foreground tabular-nums"
        >
          {timeOf(at)}
        </time>
      )}
    </article>
  );
}
