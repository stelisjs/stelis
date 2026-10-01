import { Button } from "./ui/button.js";
import { useState } from "react";
import { requestJson, reason } from "../client/http.js";
import { useStelisClient } from "./provider.js";
import type { BotTrigger } from "../stelisEvents.js";
import type { DynamicBotInstance } from "../bots/dynamic-bot-registry.js";
import { defaultBotAvatar } from "../bots/bot-avatars.js";
import type { ChatLabels } from "./chat.js";
import type { ChatRegistry } from "./dynamic-chat-bots.js";
import {
  ChatTriggerList,
  triggerIssue,
  type TriggerBot,
  type TriggerItem,
} from "./chat-bot-triggers.js";

const triggersFor = (items: readonly TriggerItem[], bot: string): BotTrigger[] =>
  items.filter((item) => item.botId === bot).map((item) => item.trigger);

const same = (a: readonly BotTrigger[], b: readonly BotTrigger[]) =>
  JSON.stringify(a) === JSON.stringify(b);

function botUpdate(instance: DynamicBotInstance, triggers: readonly BotTrigger[]) {
  const { name, template, config, newSessionPrompt, reopenedSessionPrompt, withinMs, avatar } =
    instance;
  return {
    name,
    template,
    config,
    newSessionPrompt,
    reopenedSessionPrompt,
    withinMs,
    avatar,
    ...(triggers.length > 0 ? { triggers } : {}),
    version: instance.version,
  };
}

/** Every saved bot's triggers in one list; saving updates each bot whose triggers changed. */
export function ChatTriggers({
  instances,
  registry,
  loading,
  labels,
  onSaved,
}: {
  instances: Record<string, DynamicBotInstance>;
  registry: ChatRegistry;
  loading: boolean;
  labels: ChatLabels;
  onSaved(instance: DynamicBotInstance): void;
}) {
  const client = useStelisClient();
  const bots: TriggerBot[] = Object.values(instances)
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((instance) => ({
      id: instance.id,
      name: instance.name,
      avatar: instance.avatar ?? defaultBotAvatar(instance.id),
    }));
  const saved = bots.flatMap((bot) =>
    (instances[bot.id]!.triggers ?? []).map((trigger) => ({ botId: bot.id, trigger })),
  );
  const [edits, setEdits] = useState<TriggerItem[]>();
  const [saving, setSaving] = useState(false);
  const [issue, setIssue] = useState<string>();
  const [error, setError] = useState("");
  const items = edits ?? saved;
  const changed = bots.filter(
    (bot) => !same(triggersFor(items, bot.id), instances[bot.id]!.triggers ?? []),
  );
  const dirty = changed.length > 0;
  const discard = () => {
    setEdits(undefined);
    setIssue(undefined);
    setError("");
  };
  const submit = async () => {
    if (saving || !dirty) return;
    setError("");
    const problem = items.map((item) => triggerIssue(item.trigger, registry, labels)).find(Boolean);
    setIssue(problem);
    if (problem) return;
    setSaving(true);
    const results = await Promise.allSettled(
      changed.map((bot) =>
        requestJson<DynamicBotInstance>(client.url, `/api/bots/${encodeURIComponent(bot.id)}`, {
          method: "PUT",
          body: JSON.stringify(botUpdate(instances[bot.id]!, triggersFor(items, bot.id))),
        }),
      ),
    );
    for (const result of results) if (result.status === "fulfilled") onSaved(result.value);
    const failure = results.find((result) => result.status === "rejected");
    if (failure) setError(reason(failure.reason));
    else setEdits(undefined);
    setSaving(false);
  };
  return (
    <form
      className="stelis-chat-triggers-page"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <div className="stelis-chat-triggers-all">
        <div className="stelis-chat-triggers stelis-chat-triggers-column">
          {bots.length === 0 ? (
            <p className="stelis-chat-empty" role="status">
              {loading ? labels.loading : labels.noBots}
            </p>
          ) : (
            <ChatTriggerList
              items={items}
              bots={bots}
              tagged
              onChange={(next) => {
                setEdits(next);
                setIssue(undefined);
              }}
              registry={registry}
              labels={labels}
              disabled={saving}
              error={issue}
            />
          )}
        </div>
      </div>
      <footer className="stelis-chat-create-actions">
        {error && (
          <p className="stelis-chat-config-error" role="alert">
            {error}
          </p>
        )}
        <Button variant="ghost" type="button" disabled={!dirty || saving} onClick={discard}>
          {labels.discardTriggers}
        </Button>
        <Button type="submit" disabled={!dirty || saving}>
          {saving ? labels.savingTriggers : labels.saveTriggers}
        </Button>
      </footer>
    </form>
  );
}
