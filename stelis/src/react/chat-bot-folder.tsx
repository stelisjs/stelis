import { createContext, useContext, useId, useState } from "react";
import { reason } from "../shared/reason.js";
import { Button } from "./ui/button.js";
import { Input } from "./ui/input.js";
import { Label } from "./ui/label.js";

export interface FolderLabels {
  folder: string;
  folderPlaceholder: string;
  folderHelp: string;
  chooseFolder: string;
}

export const folderLabels: FolderLabels = {
  folder: "Folder",
  folderPlaceholder: "/Users/me/notes",
  folderHelp: "Where the bot's sessions work, in every conversation.",
  chooseFolder: "Choose folder…",
};

export type PickFolder = () => Promise<string | undefined>;

export const FolderPicker = createContext<PickFolder | undefined>(undefined);

export function ChatBotFolderField({
  value,
  required,
  optionalLabel,
  error,
  disabled,
  labels,
  onChange,
}: {
  value: string;
  required: boolean;
  optionalLabel: string;
  error?: string;
  disabled?: boolean;
  labels: FolderLabels;
  onChange(folder: string): void;
}) {
  const id = useId();
  const pickFolder = useContext(FolderPicker);
  const [pickError, setPickError] = useState<string>();
  const shown = error ?? pickError;
  const choose = async (pick: PickFolder) => {
    setPickError(undefined);
    try {
      const folder = await pick();
      if (folder !== undefined) {
        onChange(folder);
      }
    } catch (err) {
      setPickError(reason(err));
    }
  };
  return (
    <div className="stelis-chat-config-field">
      <Label htmlFor={id}>
        {labels.folder}
        {required ? null : <small>{optionalLabel}</small>}
      </Label>
      <div className="st:flex st:gap-2">
        <Input
          id={id}
          autoComplete="off"
          placeholder={labels.folderPlaceholder}
          value={value}
          required={required}
          disabled={disabled}
          aria-invalid={shown === undefined ? undefined : true}
          aria-describedby={`${id}-help${shown === undefined ? "" : ` ${id}-error`}`}
          onChange={(event) => {
            setPickError(undefined);
            onChange(event.target.value);
          }}
        />
        {pickFolder === undefined ? null : (
          <Button
            type="button"
            variant="outline"
            disabled={disabled}
            onClick={() => void choose(pickFolder)}
          >
            {labels.chooseFolder}
          </Button>
        )}
      </div>
      <p id={`${id}-help`} className="stelis-chat-config-help">
        {labels.folderHelp}
      </p>
      {shown === undefined ? null : (
        <p id={`${id}-error`} className="stelis-chat-config-error">
          {shown}
        </p>
      )}
    </div>
  );
}
