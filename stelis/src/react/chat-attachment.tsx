import { useEffect, useState } from "react";
import type { Attachment } from "../core/bots/definitions/attachment.js";
import type { ChatLabels } from "./chat.js";
import type { StelisClient } from "./client.js";
import { Button } from "./ui/button.js";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogTrigger,
} from "./ui/dialog.js";

export function ChatAttachment({
  file,
  client,
  path,
  size,
  labels,
}: {
  file: Attachment;
  client: StelisClient;
  path: string;
  size: string;
  labels: Pick<ChatLabels, "viewImage" | "closeImage">;
}) {
  const [open, setOpen] = useState(false);
  const [imageFailed, setFailed] = useState(false);
  const loaded = useFileUrl(client, path);
  const { url } = loaded;
  const failed = imageFailed || loaded.failed;
  const details = (
    <>
      <span>{file.filename}</span>
      <small>{size}</small>
    </>
  );

  if (!file.mediaType.startsWith("image/") || failed) {
    return (
      <a className="stelis-chat-attachment" href={url} download={file.filename}>
        {details}
      </a>
    );
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        className="stelis-chat-attachment stelis-chat-image-attachment"
        aria-label={`${labels.viewImage}: ${file.filename}`}
      >
        <img
          src={url}
          alt={file.filename}
          loading="lazy"
          onError={() => setFailed(true)}
        />
      </DialogTrigger>
      <DialogContent className="stelis-chat-image-viewer">
        <header>
          <DialogTitle>{file.filename}</DialogTitle>
          <Button
            variant="ghost"
            type="button"
            aria-label={labels.closeImage}
            onClick={() => setOpen(false)}
          >
            ×
          </Button>
        </header>
        <img src={url} alt={file.filename} />
      </DialogContent>
    </Dialog>
  );
}

function useFileUrl(
  client: StelisClient,
  path: string,
): { url: string | undefined; failed: boolean } {
  const [loaded, setLoaded] = useState<{ url?: string; failed?: true }>({});
  const fetched = client.carriesToken;
  useEffect(() => {
    if (!fetched) {
      return;
    }
    let cancelled = false;
    let objectUrl: string | undefined;
    client.blob(path).then(
      (blob) => {
        if (!cancelled) {
          objectUrl = URL.createObjectURL(blob);
          setLoaded({ url: objectUrl });
        }
      },
      () => {
        if (!cancelled) {
          setLoaded({ failed: true });
        }
      },
    );
    return () => {
      cancelled = true;
      if (objectUrl !== undefined) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [client, path, fetched]);
  return fetched
    ? { url: loaded.url, failed: loaded.failed === true }
    : { url: `${client.url}${path}`, failed: false };
}
