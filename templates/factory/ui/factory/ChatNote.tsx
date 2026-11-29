import { cn } from "cn";
import {
  useStelisClient,
  type Attachment,
  type ChatEntry,
} from "stelisjs/react";
import { Markdown } from "./Markdown.tsx";

function File({ channelId, file }: { channelId: string; file: Attachment }) {
  const client = useStelisClient();
  const href = `${client.url}/api/channels/${encodeURIComponent(channelId)}/attachments/${encodeURIComponent(file.attachmentId)}`;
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
  channelId,
  entry,
}: {
  channelId: string;
  entry: ChatEntry;
}) {
  const developer = entry.from === "user";
  return (
    <article
      className={cn(
        "my-1 grid font-sans text-sm leading-normal text-foreground",
        developer ? "justify-items-end" : "justify-items-start pl-3",
      )}
    >
      <div
        className={cn(
          "grid min-w-0 gap-2",
          developer && "max-w-[85%] rounded-2xl border bg-card px-3.5 py-2",
        )}
      >
        {entry.text &&
          (developer ? (
            <p className="wrap-anywhere whitespace-pre-wrap">{entry.text}</p>
          ) : (
            <Markdown text={entry.text} className="leading-normal" />
          ))}
        {entry.attachments?.map((file) => (
          <File key={file.attachmentId} channelId={channelId} file={file} />
        ))}
      </div>
    </article>
  );
}
