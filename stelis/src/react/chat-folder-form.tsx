import { useId, useState } from "react";
import { SetThreadDirectory } from "../core/system/commands/stelis-commands.js";
import { reason } from "../shared/reason.js";
import { useChats } from "./chats.js";
import { useStelisClient } from "./provider.js";
import { sendForResult } from "./system-requests.js";
import { Button } from "./ui/button.js";
import { Input } from "./ui/input.js";

export interface FolderLabels {
  folder: string;
  folderPlaceholder: string;
  useFolder: string;
  savingFolder: string;
  worksIn: string;
}

export const folderLabels: FolderLabels = {
  folder: "Folder",
  folderPlaceholder: "/Users/me/notes",
  useFolder: "Use folder",
  savingFolder: "Saving…",
  worksIn: "Works in {folder}",
};

export function ChatFolderForm({
  channelId,
  threadId,
  labels,
}: {
  channelId: string;
  threadId?: string;
  labels: FolderLabels;
}) {
  const client = useStelisClient();
  const folder = useChats(
    ({ directories }) =>
      (threadId === undefined ? undefined : directories[threadId]) ??
      directories[channelId],
  );
  const [path, setPath] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const errorId = useId();
  if (folder !== undefined) {
    return (
      <p className="st:m-0 st:text-[0.8125rem] st:text-muted-foreground">
        {labels.worksIn.replace("{folder}", () => folder)}
      </p>
    );
  }
  const submit = async () => {
    const cwd = path.trim();
    if (cwd === "" || saving) {
      return;
    }
    setSaving(true);
    setError(undefined);
    try {
      await sendForResult(
        client,
        SetThreadDirectory.create({
          channelId,
          ...(threadId === undefined ? {} : { threadId }),
          cwd,
        }),
      );
    } catch (err) {
      setError(reason(err));
    } finally {
      setSaving(false);
    }
  };
  return (
    <form
      className="st:grid st:max-w-md st:gap-1.5"
      aria-label={labels.folder}
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <div className="st:flex st:gap-2">
        <Input
          aria-label={labels.folder}
          placeholder={labels.folderPlaceholder}
          value={path}
          disabled={saving}
          aria-invalid={error === undefined ? undefined : true}
          aria-describedby={error === undefined ? undefined : errorId}
          onChange={(event) => {
            setPath(event.target.value);
            setError(undefined);
          }}
        />
        <Button type="submit" disabled={saving || path.trim() === ""}>
          {saving ? labels.savingFolder : labels.useFolder}
        </Button>
      </div>
      {error === undefined ? null : (
        <p
          id={errorId}
          role="alert"
          className="st:m-0 st:text-[0.8125rem] st:text-destructive"
        >
          {error}
        </p>
      )}
    </form>
  );
}
