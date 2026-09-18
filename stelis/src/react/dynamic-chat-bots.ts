import { useEffect, useState } from "react";
import { requestJson } from "../client/http.js";
import { foldChat, type ChatMap } from "../bots/chat-board.js";
import {
  ChatOpened,
  DynamicBotCreated,
  DynamicBotUpdated,
  TaskDispatched,
  TaskFailed,
  TaskSucceeded,
} from "../stelisEvents.js";
import { BOT_SESSION_TASK_TYPE } from "../stelisTasks.js";
import type { ChatBot } from "./chat.js";
import { useStelisClient } from "./provider.js";
import type { DynamicBotInstance } from "../bots/dynamic-bot-registry.js";
import { defaultBotAvatar } from "../bots/bot-avatars.js";
import { botAvatarUrl } from "./chat-bot-avatars.js";

export interface BotConfigSchema {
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
  const [localNames, setLocalNames] = useState<string[]>([]);
  const [available, setAvailable] = useState<string[]>([]);
  const [instances, setInstances] = useState<Record<string, DynamicBotInstance>>({});
  const [templates, setTemplates] = useState<ChatBotTemplate[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [revision, setRevision] = useState(0);
  const [catchingUp, setCatchingUp] = useState(true);

  useEffect(() => {
    setProjected([]);
    setLocalNames([]);
    setAvailable([]);
    setInstances({});
    setTemplates([]);
    setCatchingUp(true);
    if (!enabled) return;
    let folded = 0;
    let chats: ChatMap = new Map();
    const names = new Set<string>();
    const latest = new Map<string, string>();
    const running = new Map<string, string>();
    const versions = new Map<string, number>();
    return client.subscribe(({ events, catchingUp }) => {
      setCatchingUp(catchingUp);
      let added = false;
      for (; folded < events.length; folded++) {
        const event = events[folded]!;
        if (event.kind !== "event") continue;
        if (DynamicBotCreated.is(event) || DynamicBotUpdated.is(event)) {
          names.add(event.payload.name);
          const version = event.version ?? (versions.get(event.payload.name) ?? 0) + 1;
          versions.set(event.payload.name, version);
          const instance = { ...event.payload, version };
          setInstances((previous) =>
            (previous[instance.name]?.version ?? 0) > version
              ? previous
              : { ...previous, [instance.name]: instance },
          );
          added = true;
        }
        chats = foldChat(chats, event);
        if (ChatOpened.is(event) && event.payload.channel.kind === "api") {
          latest.set(event.payload.bot, event.payload.chatId);
        }
        if (TaskDispatched.is(event) && event.payload.taskType === BOT_SESSION_TASK_TYPE) {
          running.set(event.payload.taskId, String(event.payload.input.chatId));
        }
        if (TaskSucceeded.is(event) || TaskFailed.is(event)) running.delete(event.payload.taskId);
      }
      setProjected(
        [...names].map((name) => {
          const chatId = latest.get(name);
          const active = [...running].filter(([, id]) => id === chatId).map(([id]) => id);
          return {
            bot: name,
            chatId,
            entries: (chatId ? (chats.get(chatId)?.messages ?? []) : []).map((message) => ({
              id: message.messageId,
              from: message.from,
              text: message.content,
            })),
            catchingUp,
            thinking: active.length > 0,
            terminalTaskId: active.at(-1),
          };
        }),
      );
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
      requestJson<{ bots: ({ name: string } & Partial<DynamicBotInstance>)[] }>(
        client.url,
        "/api/bots",
      ),
    ])
      .then(([definitions, instances]) => {
        if (!current) return;
        setTemplates(definitions.templates);
        setAvailable(instances.bots.map((bot) => bot.name));
        setInstances((previous) => {
          const next = { ...previous };
          for (const bot of instances.bots) {
            if (
              typeof bot.template === "string" &&
              bot.config !== undefined &&
              typeof bot.version === "number" &&
              bot.version >= (previous[bot.name]?.version ?? 0)
            )
              next[bot.name] = bot as DynamicBotInstance;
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

  const bots = new Map(
    projected
      .filter((bot) => available.includes(bot.bot) || localNames.includes(bot.bot))
      .map((bot) => [bot.bot, bot]),
  );
  for (const name of localNames) {
    if (!bots.has(name)) bots.set(name, { bot: name, entries: [], catchingUp });
  }
  for (const name of available) {
    if (instances[name] && !bots.has(name)) bots.set(name, { bot: name, entries: [], catchingUp });
  }
  return {
    bots: enabled
      ? [...bots.values()].map((bot) => ({
          ...bot,
          avatar: botAvatarUrl(instances[bot.bot]?.avatar ?? defaultBotAvatar(bot.bot)),
        }))
      : [],
    instances,
    templates,
    loading,
    error,
    retry: () => setRevision((value) => value + 1),
    saved: (instance: DynamicBotInstance) => {
      setInstances((previous) => ({ ...previous, [instance.name]: instance }));
      setLocalNames((previous) => [...new Set([...previous, instance.name])]);
      setRevision((value) => value + 1);
    },
  };
}
