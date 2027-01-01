import type { FieldOptionsSource } from "../core/plugins/services/plugin-options.js";
import { useEffect, useState } from "react";
import {
  CHAT_SNAPSHOT,
  chatProjection,
  type Chats,
} from "../core/bots/projections/chat-projection.js";
import {
  ListBots,
  ListBotTemplates,
} from "../core/system/commands/stelis-commands.js";
import type { ChatBot } from "./chat.js";
import type { Subscription } from "../core/system/events/stelis-events.js";
import type { ChannelThread } from "../core/bots/projections/channel-fold.js";
import { useChats } from "./chats.js";
import { foldFromSnapshot } from "./fold-from-snapshot.js";
import { useStelisClient } from "./provider.js";
import { ask } from "./system-requests.js";
import type {
  BotInstance,
  BotTemplateView,
} from "../core/bots/services/bot-registry.js";
import type { BotAvatarId } from "../core/bots/definitions/bot-avatars.js";
import { botAvatar, type ChatSquishmoji } from "./chat-bot-avatars.js";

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

export type ChatBotTemplate = Omit<BotTemplateView, "configurable"> & {
  configurable: BotConfigSchema;
};

interface BotProfile {
  avatar?: BotAvatarId;
  description?: string;
}

export interface ChatChannelView {
  channelId: string;
  name: string;
  bots: readonly string[];
  direct?: true;
  public?: true;
  topic?: string;
  thread?: ChannelThread;
  lastMessagePosition?: number;
  lastMessageAt?: string;
  subscriptions?: readonly Subscription[];
  entries: ChatBot["entries"];
  catchingUp: boolean;
  thinking?: boolean;
  terminalRunId?: string;
}

function projectConversation(
  { chats, running, channels }: Chats,
  channelId: string | undefined,
  catchingUp: boolean,
) {
  const subscriptions = channels.find(
    (channel) => channel.channelId === channelId,
  )?.bots;
  const active = Object.keys(running).filter(
    (runId) => running[runId] === channelId,
  );
  return {
    entries: channelId ? (chats[channelId] ?? []) : [],
    catchingUp,
    thinking: active.length > 0,
    terminalRunId: active.at(-1),
    ...(subscriptions === undefined ? {} : { subscriptions }),
  };
}

function projectChat(
  state: Chats,
  bot: string,
  channelId: string | undefined,
  catchingUp: boolean,
): ChatBot {
  return {
    bot,
    channelId,
    ...projectConversation(state, channelId, catchingUp),
  };
}

function projectBots(state: Chats, catchingUp: boolean) {
  return state.bots.map((id) =>
    projectChat(state, id, state.direct[id], catchingUp),
  );
}

export function projectChannels(
  state: Chats,
  catchingUp: boolean,
): ChatChannelView[] {
  return state.channels.map(({ channelId, name, bots, ...channel }) => ({
    channelId,
    name,
    bots: bots.map(({ bot }) => bot),
    ...(channel.public ? { public: true as const } : {}),
    ...(channel.topic === undefined ? {} : { topic: channel.topic }),
    ...(channel.thread === undefined ? {} : { thread: channel.thread }),
    ...(channel.lastMessagePosition === undefined
      ? {}
      : { lastMessagePosition: channel.lastMessagePosition }),
    ...(channel.lastMessageAt === undefined
      ? {}
      : { lastMessageAt: channel.lastMessageAt }),
    ...projectConversation(state, channelId, catchingUp),
  }));
}

export interface ChatBotProfile {
  bot: string;
  title: string;
  avatar: ChatSquishmoji;
  description?: string;
}

const profileCache = new WeakMap<
  object,
  {
    instances: Chats["instances"];
    listed: Promise<ReadonlyMap<string, ChatBotProfile>>;
  }
>();

function listProfiles(
  client: ReturnType<typeof useStelisClient>,
  instances: Chats["instances"],
): Promise<ReadonlyMap<string, ChatBotProfile>> {
  const cached = profileCache.get(client);
  if (cached?.instances === instances) {
    return cached.listed;
  }
  const listed = ask<{
    bots: {
      id: string;
      name?: string;
      avatar?: BotAvatarId;
      description?: string;
    }[];
  }>(client, ListBots.create({})).then(
    ({ bots }) =>
      new Map(
        bots.map(({ id, name, avatar, description }) => [
          id,
          {
            bot: id,
            title: name ?? id,
            avatar: botAvatar(id, avatar),
            ...(description === undefined ? {} : { description }),
          },
        ]),
      ),
  );
  listed.catch(() => {
    if (profileCache.get(client)?.listed === listed) {
      profileCache.delete(client);
    }
  });
  profileCache.set(client, { instances, listed });
  return listed;
}

const noProfiles: ReadonlyMap<string, ChatBotProfile> = new Map();

export function useBotProfiles(): ReadonlyMap<string, ChatBotProfile> {
  const client = useStelisClient();
  const instances = useChats((chats) => chats.instances);
  const [profiles, setProfiles] = useState(noProfiles);
  useEffect(() => {
    let current = true;
    listProfiles(client, instances)
      .then((listed) => {
        if (current) {
          setProfiles(listed);
        }
      })
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [client, instances]);
  const made = Object.values(instances);
  if (made.length === 0) {
    return profiles;
  }
  const merged = new Map(profiles);
  for (const { id, name, avatar } of made) {
    merged.set(id, {
      ...merged.get(id),
      bot: id,
      title: name,
      avatar: botAvatar(id, avatar),
    });
  }
  return merged;
}

export const profileOf = (
  profiles: ReadonlyMap<string, ChatBotProfile>,
  bot: string,
): ChatBotProfile =>
  profiles.get(bot) ?? {
    bot,
    title: bot,
    avatar: botAvatar(bot),
  };

function useChatStream() {
  const client = useStelisClient();
  const [stream, setStream] = useState<{ state: Chats; catchingUp: boolean }>();
  useEffect(() => {
    const fold = foldFromSnapshot(CHAT_SNAPSHOT, chatProjection);
    return client.subscribe((update) => {
      const state = fold(update);
      const { catchingUp } = update;
      setStream((previous) =>
        previous?.state === state && previous.catchingUp === catchingUp
          ? previous
          : { state, catchingUp },
      );
    });
  }, [client]);
  return stream;
}

export function useChatBot(bot: string, channelId?: string): ChatBot {
  const stream = useChatStream();
  if (stream === undefined) {
    return { bot, channelId, entries: [], catchingUp: true };
  }
  const { state, catchingUp } = stream;
  return projectChat(state, bot, channelId ?? state.direct[bot], catchingUp);
}

const noChats = chatProjection.initial();

export function useChatChannel(channelId: string) {
  const { state, catchingUp } = useChatStream() ?? {
    state: noChats,
    catchingUp: true,
  };
  return {
    open: state.chats[channelId] !== undefined,
    public: state.channels.some(
      (channel) => channel.channelId === channelId && channel.public,
    ),
    ...projectConversation(state, channelId, catchingUp),
  };
}

export function useChatBots(enabled: boolean, open: boolean) {
  const client = useStelisClient();
  const [projected, setProjected] = useState<ChatBot[]>([]);
  const [channels, setChannels] = useState<ChatChannelView[]>([]);
  const [localIds, setLocalIds] = useState<string[]>([]);
  const [available, setAvailable] = useState<Record<string, string>>({});
  const [profiles, setProfiles] = useState<Record<string, BotProfile>>({});
  const [instances, setInstances] = useState<Record<string, BotInstance>>({});
  const [templates, setTemplates] = useState<ChatBotTemplate[]>([]);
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
      setChannels([]);
      setLocalIds([]);
      setAvailable({});
      setProfiles({});
      setInstances({});
      setTemplates([]);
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
    const fold = foldFromSnapshot(CHAT_SNAPSHOT, chatProjection);
    let seen: Chats["instances"] | undefined;
    return client.subscribe((stream) => {
      setCatchingUp(stream.catchingUp);
      const state = fold(stream);
      setProjected(projectBots(state, stream.catchingUp));
      setChannels(projectChannels(state, stream.catchingUp));
      if (state.instances === seen) {
        return;
      }
      const first = seen === undefined;
      seen = state.instances;
      setInstances((previous) => {
        let next = previous;
        for (const instance of Object.values(state.instances)) {
          if ((previous[instance.id]?.version ?? 0) <= instance.version) {
            next = { ...next, [instance.id]: instance };
          }
        }
        return next;
      });
      if (!first) {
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
      ask<{ templates: ChatBotTemplate[] }>(
        client,
        ListBotTemplates.create({}),
      ),
      ask<{
        bots: ({ id: string; name: string } & BotProfile &
          Partial<BotInstance>)[];
      }>(client, ListBots.create({})),
    ])
      .then(([definitions, instances]) => {
        if (!current) {
          return;
        }
        setTemplates(definitions.templates);
        setAvailable(
          Object.fromEntries(
            instances.bots.map((bot) => [bot.id, bot.name ?? bot.id]),
          ),
        );
        setProfiles(
          Object.fromEntries(
            instances.bots.map(({ id, avatar, description }) => [
              id,
              {
                ...(avatar === undefined ? {} : { avatar }),
                ...(description === undefined ? {} : { description }),
              },
            ]),
          ),
        );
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
              next[id] = { ...bot, id } as BotInstance;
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
      .filter(
        (bot) =>
          Object.hasOwn(available, bot.bot) || localIds.includes(bot.bot),
      )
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
          avatar: botAvatar(
            bot.bot,
            instances[bot.bot]?.avatar ?? profiles[bot.bot]?.avatar,
          ),
          ...(profiles[bot.bot]?.description === undefined
            ? {}
            : { description: profiles[bot.bot]!.description }),
        }))
      : [],
    channels: enabled ? channels : [],
    instances,
    editable,
    templates,
    loading,
    catchingUp,
    error,
    retry: () => setRevision((value) => value + 1),
    saved: (instance: BotInstance) => {
      setInstances((previous) => ({ ...previous, [instance.id]: instance }));
      setLocalIds((previous) => [...new Set([...previous, instance.id])]);
      setRevision((value) => value + 1);
    },
  };
}
