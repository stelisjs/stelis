import type { FieldOptionsSource } from "../core/plugins/plugin-options.js";
import type { Envelope } from "../core/events/event.js";
import { useEffect, useState } from "react";
import { requestJson } from "../client/http.js";
import {
  ChatMessageReceived,
  ChatMessageSent,
  ChatOpened,
  ChatToolFinished,
  ChatToolStarted,
  DynamicBotCreated,
  DynamicBotUpdated,
  RunFailed,
  RunStarted,
  RunSucceeded,
  type SavedTrigger,
  type TriggerTemplate,
} from "../core/system/stelis-events.js";
import { foldTrigger } from "../core/triggers/trigger-fold.js";
import type { TriggerList } from "../core/triggers/trigger-registry.js";
import { BOT_SESSION_RUN_TYPE } from "../core/system/stelis-runs.js";
import type { ChatBot, ChatEntry, ChatToolCall } from "./chat.js";
import { useStelisClient } from "./provider.js";
import type { DynamicBotInstance } from "../core/bots/dynamic-bot-registry.js";
import { defaultBotAvatar } from "../core/bots/bot-avatars.js";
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

interface ChatProjection {
  chats: Map<string, ChatEntry[]>;
  ids: Set<string>;
  latest: Map<string, string>;
  running: Map<string, string>;
}

function chatMessage(event: Envelope): { chatId: string; entry: ChatEntry } | undefined {
  if (ChatMessageReceived.is(event)) {
    const { chatId, messageId, content, attachments } = event.payload;
    return {
      chatId,
      entry: {
        id: messageId,
        from: "user",
        text: content,
        ...(attachments ? { attachments } : {}),
      },
    };
  }
  if (ChatMessageSent.is(event)) {
    const { chatId, messageId, content, notice, attachments } = event.payload;
    return {
      chatId,
      entry: {
        id: messageId,
        from: "bot",
        text: content,
        ...(notice ? { notice } : {}),
        ...(attachments ? { attachments } : {}),
        ...(event.runId !== undefined ? { runId: event.runId } : {}),
      },
    };
  }
  return undefined;
}

function appendEntry(chats: Map<string, ChatEntry[]>, chatId: string, entry: ChatEntry) {
  const entries = chats.get(chatId);
  if (entries) {
    chats.set(chatId, [...entries, entry]);
  }
}

function finishTools(
  chats: Map<string, ChatEntry[]>,
  chatId: string,
  callId: string | undefined,
  result: Partial<ChatToolCall>,
) {
  const entries = chats.get(chatId);
  if (!entries) {
    return;
  }
  chats.set(
    chatId,
    entries.map((entry) =>
      entry.tool?.status === "running" && (callId === undefined || entry.id === callId)
        ? { ...entry, tool: { ...entry.tool, ...result } }
        : entry,
    ),
  );
}

function foldToolEvent(chats: Map<string, ChatEntry[]>, event: Envelope) {
  if (ChatToolStarted.is(event)) {
    const { chatId, callId, tool, summary, input } = event.payload;
    appendEntry(chats, chatId, {
      id: callId,
      from: "tool",
      text: summary,
      tool: { name: tool, status: "running", ...(input ? { input } : {}) },
    });
  }
  if (ChatToolFinished.is(event)) {
    const { chatId, callId, output, error } = event.payload;
    finishTools(chats, chatId, callId, toolResult(output, error));
  }
}

function toolResult(output: string | undefined, error: string | undefined): Partial<ChatToolCall> {
  if (error !== undefined) {
    return { status: "failed", output: error };
  }
  return output === undefined ? { status: "done" } : { status: "done", output };
}

function foldChatEvent({ chats, ids, latest, running }: ChatProjection, event: Envelope) {
  if (ChatOpened.is(event)) {
    const { chatId, bot } = event.payload;
    if (!chats.has(chatId)) {
      chats.set(chatId, []);
    }
    ids.add(bot);
    latest.set(bot, chatId);
  }
  const message = chatMessage(event);
  if (message) {
    appendEntry(chats, message.chatId, message.entry);
  }
  foldToolEvent(chats, event);
  if (RunStarted.is(event) && event.payload.runType === BOT_SESSION_RUN_TYPE) {
    running.set(event.payload.runId, String(event.payload.tags.chatId));
  }
  if (RunSucceeded.is(event) || RunFailed.is(event)) {
    const chatId = running.get(event.payload.runId);
    if (chatId !== undefined) {
      finishTools(chats, chatId, undefined, { status: "done" });
    }
    if (RunFailed.is(event) && chatId !== undefined) {
      appendEntry(chats, chatId, { id: event.id, from: "system", text: "", status: "failed" });
    }
    running.delete(event.payload.runId);
  }
}

function projectBots({ chats, ids, latest, running }: ChatProjection, catchingUp: boolean) {
  return [...ids].map((id): ChatBot => {
    const chatId = latest.get(id);
    const active = [...running].filter(([, id]) => id === chatId).map(([id]) => id);
    return {
      bot: id,
      chatId,
      entries: chatId ? (chats.get(chatId) ?? []) : [],
      catchingUp,
      thinking: active.length > 0,
      terminalRunId: active.at(-1),
    };
  });
}

export function useDynamicChatBots(enabled: boolean, open: boolean) {
  const client = useStelisClient();
  const [projected, setProjected] = useState<ChatBot[]>([]);
  const [localIds, setLocalIds] = useState<string[]>([]);
  const [available, setAvailable] = useState<Record<string, string>>({});
  const [instances, setInstances] = useState<Record<string, DynamicBotInstance>>({});
  const [templates, setTemplates] = useState<ChatBotTemplate[]>([]);
  const [registry, setRegistry] = useState<ChatRegistry>({ events: [], commands: [] });
  const [triggers, setTriggers] = useState<TriggerList>(EMPTY_TRIGGERS);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [revision, setRevision] = useState(0);
  const [catchingUp, setCatchingUp] = useState(true);
  const [request, setRequest] = useState({ client, enabled, open, revision });
  if (
    request.client !== client ||
    request.enabled !== enabled ||
    request.open !== open ||
    request.revision !== revision
  ) {
    setRequest({ client, enabled, open, revision });
    if (request.client !== client || request.enabled !== enabled) {
      setProjected([]);
      setLocalIds([]);
      setAvailable({});
      setInstances({});
      setTemplates([]);
      setRegistry({ events: [], commands: [] });
      setTriggers(EMPTY_TRIGGERS);
      setCatchingUp(true);
    }
    if (enabled) {
      setLoading(true);
      setError(false);
    }
  }

  useEffect(() => {
    if (!enabled) {
      return;
    }
    let folded = 0;
    const saved = new Map<string, SavedTrigger>();
    let savedVersion = 0;
    const projection: ChatProjection = {
      chats: new Map(),
      ids: new Set(),
      latest: new Map(),
      running: new Map(),
    };
    const versions = new Map<string, number>();
    return client.subscribe(({ events, catchingUp }) => {
      setCatchingUp(catchingUp);
      let added = false;
      let triggersChanged = false;
      for (; folded < events.length; folded++) {
        const event = events[folded]!;
        if (event.kind !== "event") {
          continue;
        }
        if (DynamicBotCreated.is(event) || DynamicBotUpdated.is(event)) {
          const id = event.payload.id;
          projection.ids.add(id);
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
        foldChatEvent(projection, event);
      }
      setProjected(projectBots(projection, catchingUp));
      if (triggersChanged) {
        const next = { triggers: [...saved.values()], version: savedVersion };
        setTriggers((previous) => newer(previous, next));
      }
      if (added) {
        setRevision((value) => value + 1);
      }
    });
  }, [client, enabled]);

  useEffect(() => {
    if (!enabled) {
      return;
    }
    let current = true;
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
        if (!current) {
          return;
        }
        setTemplates(definitions.templates);
        setRegistry({
          events: declared.events ?? [],
          commands: declared.commands ?? [],
          triggerTemplates: declared.triggerTemplates,
        });
        setTriggers((previous) => newer(previous, loaded));
        setAvailable(Object.fromEntries(instances.bots.map((bot) => [bot.id, bot.name ?? bot.id])));
        setInstances((previous) => {
          const next = { ...previous };
          for (const bot of instances.bots) {
            const id = bot.id;
            if (
              typeof bot.template === "string" &&
              bot.config !== undefined &&
              typeof bot.version === "number" &&
              bot.version >= (previous[id]?.version ?? 0)
            ) {
              next[id] = { ...bot, id } as DynamicBotInstance;
            }
          }
          return next;
        });
      })
      .catch(() => {
        if (current) {
          setError(true);
        }
      })
      .finally(() => {
        if (current) {
          setLoading(false);
        }
      });
    return () => {
      current = false;
    };
  }, [client, enabled, open, revision]);

  const editable = Object.fromEntries(
    Object.entries(instances).filter(([, instance]) =>
      templates.some((template) => template.name === instance.template),
    ),
  );
  const bots = new Map(
    projected
      .filter((bot) => Object.hasOwn(available, bot.bot) || localIds.includes(bot.bot))
      .map((bot) => [bot.bot, bot]),
  );
  for (const id of localIds) {
    if (!bots.has(id)) {
      bots.set(id, { bot: id, entries: [], catchingUp });
    }
  }
  for (const id of Object.keys(available)) {
    if (!bots.has(id)) {
      bots.set(id, { bot: id, entries: [], catchingUp });
    }
  }
  return {
    bots: enabled
      ? [...bots.values()].map((bot) => ({
          ...bot,
          title: instances[bot.bot]?.name ?? available[bot.bot] ?? bot.bot,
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
