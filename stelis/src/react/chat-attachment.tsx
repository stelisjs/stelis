import { useState } from "react";
import type { Attachment } from "../core/bots/definitions/attachment.js";
import type { ChatLabels } from "./chat.js";
import { Button } from "./ui/button.js";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogTrigger,
} from "./ui/dialog.js";

export function ChatAttachment({
  file,
  url,
  size,
  labels,
}: {
  file: Attachment;
  url: string;
  size: string;
  labels: Pick<ChatLabels, "viewImage" | "closeImage">;
}) {
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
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
