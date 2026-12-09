import { useId, useSyncExternalStore } from "react";
import { Checkbox } from "./ui/checkbox.js";
import { Label } from "./ui/label.js";

export const preferenceLabels = {
  chatSettings: "Chat",
  showSystemMessages: "Show system messages",
  showSystemMessagesHelp:
    "Messages the app posts into direct messages and channels, such as the one that asks a new bot to introduce itself.",
};

export type PreferenceLabels = {
  [Key in keyof typeof preferenceLabels]: string;
};

const SHOW_SYSTEM_KEY = "stelis.chat.showSystemMessages";
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const readShowSystem = () => localStorage.getItem(SHOW_SYSTEM_KEY) === "true";

export function useShowSystemMessages(): boolean {
  return useSyncExternalStore(subscribe, readShowSystem, () => false);
}

function setShowSystem(show: boolean) {
  if (show) {
    localStorage.setItem(SHOW_SYSTEM_KEY, "true");
  } else {
    localStorage.removeItem(SHOW_SYSTEM_KEY);
  }
  for (const listener of listeners) {
    listener();
  }
}

export function ChatPreferences({ labels }: { labels: PreferenceLabels }) {
  const id = useId();
  const show = useShowSystemMessages();
  return (
    <div className="stelis-chat-plugin-settings">
      <div className="stelis-chat-plugin-scroll">
        <div className="stelis-chat-preference">
          <Checkbox
            id={id}
            checked={show}
            aria-describedby={`${id}-help`}
            onCheckedChange={(checked) => setShowSystem(checked === true)}
          />
          <span>
            <Label htmlFor={id}>{labels.showSystemMessages}</Label>
            <small id={`${id}-help`}>{labels.showSystemMessagesHelp}</small>
          </span>
        </div>
      </div>
    </div>
  );
}
