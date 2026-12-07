import { useEffect, useId, useRef, useState } from "react";
import { Button } from "./ui/button.js";
import { Checkbox } from "./ui/checkbox.js";
import { Input } from "./ui/input.js";
import { Label } from "./ui/label.js";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "./ui/select.js";
import { ChatBackButton, ChatCloseButton } from "./chat-header-buttons.js";
import { CreateChannel } from "../core/system/commands/stelis-commands.js";
import type { Subscription } from "../core/system/events/stelis-events.js";
import { sendForResult } from "./system-requests.js";
import { useStelisClient } from "./provider.js";
import type { ChatBot, ChatLabels } from "./chat.js";

type Notify = Subscription["notify"];

export function ChatCreateChannel({
  bots,
  labels,
  onCancel,
  onClose,
  onCreated,
}: {
  bots: readonly Pick<ChatBot, "bot" | "title">[];
  labels: ChatLabels;
  onCancel(): void;
  onClose(): void;
  onCreated(channelId: string): void;
}) {
  const client = useStelisClient();
  const id = useId();
  const nameInput = useRef<HTMLInputElement>(null);
  const [name, setName] = useState("");
  const [chosen, setChosen] = useState<Record<string, Notify>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    nameInput.current?.focus();
    return () => {
      mounted.current = false;
    };
  }, []);
  const subscriptions = bots.flatMap(({ bot }) =>
    chosen[bot] === undefined ? [] : [{ bot, notify: chosen[bot] }],
  );
  const notifyLabels: Record<Notify, string> = {
    all: labels.notifyAll,
    mentions: labels.notifyMentions,
  };
  const submit = async () => {
    if (saving || !name.trim() || subscriptions.length === 0) {
      return;
    }
    setError("");
    setSaving(true);
    try {
      const { channelId } = await sendForResult(
        client,
        CreateChannel.create({ name: name.trim(), bots: subscriptions }),
      );
      onCreated(channelId);
    } catch (failure) {
      if (mounted.current) {
        setError(
          failure instanceof Error
            ? failure.message
            : labels.createChannelFailed,
        );
      }
    } finally {
      if (mounted.current) {
        setSaving(false);
      }
    }
  };
  return (
    <>
      <header className="stelis-chat-header stelis-chat-toolbar">
        <ChatBackButton
          label={labels.back}
          disabled={saving}
          onClick={onCancel}
        />
        <div className="stelis-chat-title">
          <strong>{labels.newChannel}</strong>
          <small>{labels.createChannelHelp}</small>
        </div>
        <ChatCloseButton label={labels.close} onClick={onClose} />
      </header>
      <div className="stelis-chat-create-layout stelis-chat-create-channel">
        <form
          id={`${id}-form`}
          className="stelis-chat-create"
          aria-label={labels.newChannel}
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <div className="stelis-chat-create-scroll">
            <fieldset disabled={saving} className="stelis-chat-create-fields">
              <section className="stelis-chat-create-section stelis-chat-create-compact">
                <div className="stelis-chat-config-field">
                  <Label htmlFor={id}>{labels.channelName}</Label>
                  <Input
                    ref={nameInput}
                    id={id}
                    autoComplete="off"
                    value={name}
                    required
                    onChange={(event) => setName(event.target.value)}
                  />
                </div>
              </section>
              <section
                className="stelis-chat-create-section stelis-chat-create-compact"
                aria-label={labels.channelBots}
              >
                <h3>{labels.channelBots}</h3>
                {bots.map(({ bot, title = bot }) => {
                  const notify = chosen[bot];
                  return (
                    <div
                      key={bot}
                      className="stelis-chat-config-field stelis-chat-subscription"
                      role="group"
                      aria-label={title}
                    >
                      <Label>
                        <Checkbox
                          checked={notify !== undefined}
                          onCheckedChange={(checked) =>
                            setChosen((previous) =>
                              checked
                                ? { ...previous, [bot]: "all" }
                                : Object.fromEntries(
                                    Object.entries(previous).filter(
                                      ([each]) => each !== bot,
                                    ),
                                  ),
                            )
                          }
                        />
                        {title}
                      </Label>
                      <Select
                        disabled={notify === undefined}
                        value={notify ?? "all"}
                        onValueChange={(value) =>
                          setChosen((previous) => ({
                            ...previous,
                            [bot]: value as Notify,
                          }))
                        }
                      >
                        <SelectTrigger
                          className="st:w-full"
                          aria-label={`${labels.channelNotify} ${title}`}
                        >
                          <SelectValue>
                            {notifyLabels[notify ?? "all"]}
                          </SelectValue>
                        </SelectTrigger>
                        <SelectContent>
                          {(["all", "mentions"] as const).map((value) => (
                            <SelectItem key={value} value={value}>
                              {notifyLabels[value]}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  );
                })}
              </section>
            </fieldset>
          </div>
        </form>
        <footer className="stelis-chat-create-actions">
          {error && (
            <p className="stelis-chat-config-error" role="alert">
              {error}
            </p>
          )}
          <Button
            variant="ghost"
            type="button"
            disabled={saving}
            onClick={onCancel}
          >
            {labels.cancelCreateBot}
          </Button>
          <Button
            type="submit"
            form={`${id}-form`}
            disabled={saving || !name.trim() || subscriptions.length === 0}
          >
            {saving ? labels.creatingChannel : labels.createChannel}
          </Button>
        </footer>
      </div>
    </>
  );
}
