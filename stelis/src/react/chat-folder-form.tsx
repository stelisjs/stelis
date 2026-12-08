import { createContext, useContext, useId, useState } from "react";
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
  chooseFolder: string;
  typeFolder: string;
  worksIn: string;
}

export const folderLabels: FolderLabels = {
  folder: "Folder",
  folderPlaceholder: "/Users/me/notes",
  useFolder: "Use folder",
  savingFolder: "Saving…",
  chooseFolder: "Choose folder…",
  typeFolder: "Type a path",
  worksIn: "Works in {folder}",
};

export type PickFolder = () => Promise<string | undefined>;

export const FolderPicker = createContext<PickFolder | undefined>(undefined);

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
  const pickFolder = useContext(FolderPicker);
  const folder = useChats(
    ({ directories }) =>
      (threadId === undefined ? undefined : directories[threadId]) ??
      directories[channelId],
  );
  const [path, setPath] = useState("");
  const [typing, setTyping] = useState(pickFolder === undefined);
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
  const save = async (cwd: string) => {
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
  const choose = async (pick: PickFolder) => {
    setError(undefined);
    let cwd: string | undefined;
    try {
      cwd = await pick();
    } catch (err) {
      setError(reason(err));
      return;
    }
    if (cwd !== undefined) {
      await save(cwd);
    }
  };
  const described = error === undefined ? undefined : errorId;
  return (
    <form
      className="st:grid st:max-w-md st:gap-1.5"
      aria-label={labels.folder}
      onSubmit={(event) => {
        event.preventDefault();
        const cwd = path.trim();
        if (cwd !== "" && !saving) {
          void save(cwd);
        }
      }}
    >
      {pickFolder === undefined ? null : (
        <div className="st:flex st:gap-2">
          <Button
            type="button"
            disabled={saving}
            aria-describedby={typing ? undefined : described}
            onClick={() => void choose(pickFolder)}
          >
            {saving && !typing ? labels.savingFolder : labels.chooseFolder}
          </Button>
          {typing ? null : (
            <Button
              type="button"
              variant="ghost"
              disabled={saving}
              onClick={() => setTyping(true)}
            >
              {labels.typeFolder}
            </Button>
          )}
        </div>
      )}
      {typing ? (
        <div className="st:flex st:gap-2">
          <Input
            aria-label={labels.folder}
            placeholder={labels.folderPlaceholder}
            value={path}
            autoFocus={pickFolder !== undefined}
            disabled={saving}
            aria-invalid={error === undefined ? undefined : true}
            aria-describedby={described}
            onChange={(event) => {
              setPath(event.target.value);
              setError(undefined);
            }}
          />
          <Button type="submit" disabled={saving || path.trim() === ""}>
            {saving ? labels.savingFolder : labels.useFolder}
          </Button>
        </div>
      ) : null}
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
