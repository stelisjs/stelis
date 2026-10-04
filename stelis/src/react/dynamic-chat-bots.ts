import type { FieldOptionsSource } from "../config/plugin-options.js";
import { useEffect, useMemo, useState } from "react";
import { requestJson } from "../client/http.js";
import {
  ChatMessageReceived,
  ChatMessageSent,
  ChatOpened,
  DynamicBotCreated,
  DynamicBotUpdated,
  TaskDispatched,
  TaskFailed,
  TaskSucceeded,
  type SavedTrigger,
  type TriggerTemplate,
} from "../stelisEvents.js";
import { foldTrigger } from "../triggers/trigger-fold.js";
import type { TriggerList } from "../triggers/trigger-registry.js";
import { BOT_SESSION_TASK_TYPE } from "../stelisTasks.js";
import type { ChatBot, ChatEntry } from "./chat.js";
import { useStelisClient } from "./provider.js";
import type { DynamicBotInstance } from "../bots/dynamic-bot-registry.js";
import { defaultBotAvatar } from "../bots/bot-avatars.js";
import { botAvatarUrl } from "./chat-bot-avatars.js";

export interface BotConfigSchema {
  "x-stelis-options"?: FieldOptionsSource;
  writeOnly?: boolean;
  format?: string;
  type?: string | string[];
  title?: string;
  description?: string;
  default?: unknown;
  enum?: unknown[];
  const?: unknown;
  properties?: Record<string, BotConfigSchema>;
  required?: string[];
  items?: BotConfigSchema;
  minLength?: number;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
  anyOf?: BotConfigSchema[];
  oneOf?: BotConfigSchema[];
  $ref?: string;
}

export interface RegistryEntry {
  name: string;
  schema: BotConfigSchema;
}

export interface ChatRegistry {
  events: RegistryEntry[];
  commands: RegistryEntry[];
  triggerTemplates?: TriggerTemplate[];
}

export type { TriggerList };

const EMPTY_TRIGGERS: TriggerList = { triggers: [], version: 0 };

// Folded from the subscription and loaded from `GET /api/triggers` alike; the
// newer version wins whichever source brings it.
const newer = (previous: TriggerList, next: TriggerList) =>
  !Array.isArray(next.triggers) ||
  typeof next.version !== "number" ||
  next.version <= previous.version
    ? previous
    : next;

export interface ChatBotTemplate {
  newSessionPrompt: string;
  reopenedSessionPrompt: string;
  reopens: boolean;
  withinMs?: number;
  name: string;
  configurable: BotConfigSchema;
}

export function useDynamicChatBots(enabled: boolean, open: boolean) {
  const client = useStelisClient();
  const [projected, setProjected] = useState<ChatBot[]>([]);
  const [localIds, setLocalIds] = useState<string[]>([]);
  const [available, setAvailable] = useState<string[]>([]);
  const [instances, setInstances] = useState<Record<string, DynamicBotInstance>>({});
  const [templates, setTemplates] = useState<ChatBotTemplate[]>([]);
  const [registry, setRegistry] = useState<ChatRegistry>({ events: [], commands: [] });
  const [triggers, setTriggers] = useState<TriggerList>(EMPTY_TRIGGERS);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [revision, setRevision] = useState(0);
  const [catchingUp, setCatchingUp] = useState(true);

  useEffect(() => {
    setProjected([]);
    setLocalIds([]);
    setAvailable([]);
    setInstances({});
    setTemplates([]);
    setRegistry({ events: [], commands: [] });
    setTriggers(EMPTY_TRIGGERS);
    setCatchingUp(true);
    if (!enabled) return;
    let folded = 0;
    const saved = new Map<string, SavedTrigger>();
    let savedVersion = 0;
    // Keep system notices and messages together in log order, including on replay.
    const chats = new Map<string, ChatEntry[]>();
    const ids = new Set<string>();
    const latest = new Map<string, string>();
    const running = new Map<string, string>();
    const versions = new Map<string, number>();
    return client.subscribe(({ events, catchingUp }) => {
      setCatchingUp(catchingUp);
      let added = false;
      let triggersChanged = false;
      for (; folded < events.length; folded++) {
        const event = events[folded]!;
        if (event.kind !== "event") continue;
        if (DynamicBotCreated.is(event) || DynamicBotUpdated.is(event)) {
          const id = event.payload.id;
          ids.add(id);
          const version = event.version ?? (versions.get(id) ?? 0) + 1;
          versions.set(id, version);
          const instance = { ...event.payload, id, version };
          setInstances((previous) =>
            (previous[instance.id]?.version ?? 0) > version
              ? previous
              : { ...previous, [instance.id]: instance },
          );
          added = true;
        }
        const triggerVersion = foldTrigger(saved, event, savedVersion);
        if (triggerVersion !== undefined) {
          savedVersion = triggerVersion;
          triggersChanged = true;
        }
        if (ChatOpened.is(event)) {
          const { chatId, bot } = event.payload;
          if (!chats.has(chatId)) chats.set(chatId, []);
          latest.set(bot, chatId);
        }
        if (ChatMessageReceived.is(event) || ChatMessageSent.is(event)) {
          const { chatId, messageId, content } = event.payload;
          const entries = chats.get(chatId);
          if (entries)
            chats.set(chatId, [
              ...entries,
              {
                id: messageId,
                from: ChatMessageReceived.is(event) ? "user" : "bot",
                text: content,
                ...(ChatMessageSent.is(event) && event.payload.notice
                  ? { notice: event.payload.notice }
                  : {}),
                ...(ChatMessageReceived.is(event) && event.payload.attachments
                  ? { attachments: event.payload.attachments }
                  : {}),
                ...(ChatMessageSent.is(event) && event.taskId !== undefined
                  ? { taskId: event.taskId }
                  : {}),
              },
            ]);
        }
        if (TaskDispatched.is(event) && event.payload.taskType === BOT_SESSION_TASK_TYPE) {
          running.set(event.payload.taskId, String(event.payload.input.chatId));
        }
        if (TaskSucceeded.is(event) || TaskFailed.is(event)) {
          const chatId = running.get(event.payload.taskId);
          const entries = chatId === undefined ? undefined : chats.get(chatId);
          if (TaskFailed.is(event) && chatId !== undefined && entries) {
            chats.set(chatId, [
              ...entries,
              { id: event.id, from: "system", text: "", status: "failed" },
            ]);
          }
          running.delete(event.payload.taskId);
        }
      }
      setProjected(
        [...ids].map((id) => {
          const chatId = latest.get(id);
          const active = [...running].filter(([, id]) => id === chatId).map(([id]) => id);
          return {
            bot: id,
            chatId,
            entries: chatId ? (chats.get(chatId) ?? []) : [],
            catchingUp,
            thinking: active.length > 0,
            terminalTaskId: active.at(-1),
          };
        }),
      );
      if (triggersChanged) {
        const next = { triggers: [...saved.values()], version: savedVersion };
        setTriggers((previous) => newer(previous, next));
      }
      if (added) setRevision((value) => value + 1);
    });
  }, [client, enabled]);

  useEffect(() => {
    if (!enabled) return;
    let current = true;
    setLoading(true);
    setError(false);
    void Promise.all([
      requestJson<{ templates: ChatBotTemplate[] }>(client.url, "/api/dynamic-bot-templates"),
      requestJson<{ bots: ({ id: string; name: string } & Partial<DynamicBotInstance>)[] }>(
        client.url,
        "/api/bots",
      ),
      requestJson<ChatRegistry>(client.url, "/api/registry"),
      requestJson<TriggerList>(client.url, "/api/triggers"),
    ])
      .then(([definitions, instances, declared, loaded]) => {
        if (!current) return;
        setTemplates(definitions.templates);
        setRegistry({
          events: declared.events ?? [],
          commands: declared.commands ?? [],
          triggerTemplates: declared.triggerTemplates,
        });
        setTriggers((previous) => newer(previous, loaded));
        setAvailable(instances.bots.map((bot) => bot.id));
        setInstances((previous) => {
          const next = { ...previous };
          for (const bot of instances.bots) {
            const id = bot.id;
            if (
              typeof bot.template === "string" &&
              bot.config !== undefined &&
              typeof bot.version === "number" &&
              bot.version >= (previous[id]?.version ?? 0)
            )
              next[id] = { ...bot, id } as DynamicBotInstance;
          }
          return next;
        });
      })
      .catch(() => {
        if (current) setError(true);
      })
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => {
      current = false;
    };
  }, [client, enabled, open, revision]);

  const editable = useMemo(
    () =>
      Object.fromEntries(
        Object.entries(instances).filter(([, instance]) =>
          templates.some((template) => template.name === instance.template),
        ),
      ),
    [instances, templates],
  );
  const bots = new Map(
    projected
      .filter((bot) => available.includes(bot.bot) || localIds.includes(bot.bot))
      .map((bot) => [bot.bot, bot]),
  );
  for (const id of localIds) {
    if (!bots.has(id)) bots.set(id, { bot: id, entries: [], catchingUp });
  }
  for (const id of available) {
    if (instances[id] && !bots.has(id)) bots.set(id, { bot: id, entries: [], catchingUp });
  }
  return {
    bots: enabled
      ? [...bots.values()].map((bot) => ({
          ...bot,
          title: instances[bot.bot]?.name ?? bot.bot,
          avatar: botAvatarUrl(instances[bot.bot]?.avatar ?? defaultBotAvatar(bot.bot)),
        }))
      : [],
    instances,
    editable,
    templates,
    registry,
    triggers,
    loading,
    error,
    retry: () => setRevision((value) => value + 1),
    saved: (instance: DynamicBotInstance) => {
      setInstances((previous) => ({ ...previous, [instance.id]: instance }));
      setLocalIds((previous) => [...new Set([...previous, instance.id])]);
      setRevision((value) => value + 1);
    },
    triggersSaved: (list: TriggerList) => setTriggers((previous) => newer(previous, list)),
  };
}
