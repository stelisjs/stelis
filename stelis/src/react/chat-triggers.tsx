import { Button } from "./ui/button.js";
import { useState, type ReactNode } from "react";
import { requestJson, reason } from "../client/http.js";
import { useStelisClient } from "./provider.js";
import type { SavedTrigger } from "../stelisEvents.js";
import type { DynamicBotInstance } from "../bots/dynamic-bot-registry.js";
import { defaultBotAvatar } from "../bots/bot-avatars.js";
import type { ChatLabels } from "./chat.js";
import type { ChatRegistry, TriggerList } from "./dynamic-chat-bots.js";
import {
  ChatTriggerList,
  mentionsBot,
  triggerIssue,
  type EditableTrigger,
  type TriggerBot,
} from "./chat-bot-triggers.js";

const same = (a: readonly EditableTrigger[], b: readonly EditableTrigger[]) =>
  JSON.stringify(a) === JSON.stringify(b);

export function triggerBots(instances: Record<string, DynamicBotInstance>): TriggerBot[] {
  return Object.values(instances)
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((instance) => ({
      id: instance.id,
      name: instance.name,
      avatar: instance.avatar ?? defaultBotAvatar(instance.id),
    }));
}

/**
 * Edits a slice of the saved list and saves the whole list in one `PUT`,
 * carrying the version the edits started from. `slice` picks what is shown;
 * `compose` puts the edited slice back into the saved list; `frame` lays out
 * the list and its actions footer.
 */
function TriggerEditor({
  saved,
  slice = (triggers) => [...triggers],
  compose = (_, items) => [...items],
  frame = (list, actions) => (
    <>
      {list}
      {actions}
    </>
  ),
  bots,
  recipient,
  registry,
  labels,
  disabled = false,
  empty,
  onSaved,
}: {
  saved: TriggerList;
  slice?(triggers: readonly SavedTrigger[]): SavedTrigger[];
  compose?(triggers: readonly SavedTrigger[], items: readonly EditableTrigger[]): EditableTrigger[];
  frame?(list: ReactNode, actions: ReactNode): ReactNode;
  bots: readonly TriggerBot[];
  recipient?: string;
  registry: ChatRegistry;
  labels: ChatLabels;
  disabled?: boolean;
  empty?: string;
  onSaved(list: TriggerList): void;
}) {
  const client = useStelisClient();
  const shown = slice(saved.triggers);
  // The version is taken at the first edit, so a save answers for the list
  // the edits were made against.
  const [edits, setEdits] = useState<{ items: EditableTrigger[]; version: number }>();
  const [saving, setSaving] = useState(false);
  const [issue, setIssue] = useState<string>();
  const [error, setError] = useState("");
  const items = edits?.items ?? shown;
  const dirty = edits !== undefined && !same(edits.items, shown);
  const discard = () => {
    setEdits(undefined);
    setIssue(undefined);
    setError("");
  };
  const submit = async () => {
    if (saving || !dirty) return;
    setError("");
    const problem = items.map((item) => triggerIssue(item, registry, labels)).find(Boolean);
    setIssue(problem);
    if (problem) return;
    setSaving(true);
    try {
      const list = await requestJson<TriggerList>(client.url, "/api/triggers", {
        method: "PUT",
        body: JSON.stringify({
          triggers: compose(saved.triggers, items),
          version: edits!.version,
        }),
      });
      onSaved(list);
      setEdits(undefined);
    } catch (failure) {
      setError(reason(failure));
    } finally {
      setSaving(false);
    }
  };
  return frame(
    empty !== undefined ? (
      <p className="stelis-chat-empty" role="status">
        {empty}
      </p>
    ) : (
      <ChatTriggerList
        items={items}
        bots={bots}
        recipient={recipient}
        onChange={(next) => {
          setEdits((previous) => ({ items: next, version: previous?.version ?? saved.version }));
          setIssue(undefined);
        }}
        registry={registry}
        labels={labels}
        disabled={disabled || saving}
        error={issue}
      />
    ),
    <footer className="stelis-chat-create-actions">
      {error && (
        <p className="stelis-chat-config-error" role="alert">
          {error}
        </p>
      )}
      <Button
        variant="ghost"
        type="button"
        disabled={disabled || !dirty || saving}
        onClick={discard}
      >
        {labels.discardTriggers}
      </Button>
      <Button type="button" disabled={disabled || !dirty || saving} onClick={() => void submit()}>
        {saving ? labels.savingTriggers : labels.saveTriggers}
      </Button>
    </footer>,
  );
}

/** Every saved trigger in list order; saving sends the full list once. */
export function ChatTriggers({
  triggers,
  instances,
  registry,
  loading,
  labels,
  onSaved,
}: {
  triggers: TriggerList;
  instances: Record<string, DynamicBotInstance>;
  registry: ChatRegistry;
  loading: boolean;
  labels: ChatLabels;
  onSaved(list: TriggerList): void;
}) {
  return (
    <div className="stelis-chat-triggers-page">
      <TriggerEditor
        saved={triggers}
        frame={(list, actions) => (
          <>
            <div className="stelis-chat-triggers-all">
              <div className="stelis-chat-triggers stelis-chat-triggers-column">{list}</div>
            </div>
            {actions}
          </>
        )}
        bots={triggerBots(instances)}
        registry={registry}
        labels={labels}
        empty={loading ? labels.loading : undefined}
        onSaved={onSaved}
      />
    </div>
  );
}

/**
 * The bot editor's panel: the triggers that mention the bot, saved back into
 * the full list in place, with additions at the end.
 */
export function ChatBotTriggers({
  bot,
  triggers,
  instances,
  registry,
  labels,
  disabled,
  onSaved,
}: {
  bot: TriggerBot;
  triggers: TriggerList;
  instances: Record<string, DynamicBotInstance>;
  registry: ChatRegistry;
  labels: ChatLabels;
  disabled: boolean;
  onSaved(list: TriggerList): void;
}) {
  const bots = triggerBots(instances);
  return (
    <section className="stelis-chat-triggers" aria-label={labels.triggers}>
      <header>
        <h3>{labels.triggers}</h3>
      </header>
      <TriggerEditor
        saved={triggers}
        slice={(saved) => saved.filter((trigger) => mentionsBot(trigger, bot.id))}
        compose={(saved, items) => [
          ...saved.flatMap((trigger) => {
            if (!mentionsBot(trigger, bot.id)) return [trigger];
            const edited = items.find((item) => item.id === trigger.id);
            return edited === undefined ? [] : [edited];
          }),
          ...items.filter((item) => item.id === undefined),
        ]}
        bots={bots.some((candidate) => candidate.id === bot.id) ? bots : [bot, ...bots]}
        recipient={bot.id}
        registry={registry}
        labels={labels}
        disabled={disabled}
        onSaved={onSaved}
      />
    </section>
  );
}
