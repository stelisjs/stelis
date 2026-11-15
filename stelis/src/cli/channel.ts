import type { ChannelMessage } from "../core/bots/channel.js";
import type { ChannelSummary } from "../core/bots/chat-service.js";
import type { CommandOutcome } from "../core/events/command.js";
import {
  AssignChannelBots,
  CreateChannel,
  DeleteChannel,
  ListChannels,
  ReadChannel,
  SendChannelMessage,
} from "../core/system/stelis-events.js";
import { formatRows } from "./run-format.js";
import { CliError, request, resolveBaseUrl } from "./shared.js";

export interface ChannelOptions {
  server?: string;
}

export interface CreateChannelOptions extends ChannelOptions {
  bot?: string[];
}

export async function channels(options: ChannelOptions = {}): Promise<void> {
  const baseUrl = await resolveBaseUrl(options.server);
  const list = await listChannels(baseUrl);
  if (list.length === 0) {
    console.log("no channels.");
    return;
  }
  for (const line of formatRows([
    ["CHANNEL", "NAME", "BOTS", "MESSAGES"],
    ...list.map((channel) => [
      channel.channelId,
      channel.name,
      channel.bots.join(", ") || "-",
      String(channel.messages),
    ]),
  ])) {
    console.log(line);
  }
}

export async function createChannel(
  name: string | undefined,
  options: CreateChannelOptions = {},
): Promise<void> {
  const channelName = required(name, "stelis channel create <name> [--bot <id> ...]");
  const baseUrl = await resolveBaseUrl(options.server);
  const result = await send(baseUrl, CreateChannel.name, {
    name: channelName,
    bots: options.bot ?? [],
  });
  console.log(`channel ${String(result["channelId"])} "${channelName}" created.`);
}

export async function assignChannelBots(
  channel: string | undefined,
  bots: readonly string[],
  options: ChannelOptions = {},
): Promise<void> {
  const ref = required(channel, "stelis channel assign <channel> <bot...>");
  const baseUrl = await resolveBaseUrl(options.server);
  const { channelId, name } = await findChannel(baseUrl, ref);
  await send(baseUrl, AssignChannelBots.name, { channelId, bots });
  console.log(`"${name}" bots: ${bots.join(", ") || "none"}.`);
}

export async function deleteChannel(
  channel: string | undefined,
  options: ChannelOptions = {},
): Promise<void> {
  const ref = required(channel, "stelis channel delete <channel>");
  const baseUrl = await resolveBaseUrl(options.server);
  const { channelId, name } = await findChannel(baseUrl, ref);
  await send(baseUrl, DeleteChannel.name, { channelId });
  console.log(`channel "${name}" deleted.`);
}

export async function sendToChannel(
  channel: string | undefined,
  text: string | undefined,
  options: ChannelOptions = {},
): Promise<void> {
  const usage = 'stelis channel send <channel> "text"';
  const ref = required(channel, usage);
  const content = required(text, usage);
  const baseUrl = await resolveBaseUrl(options.server);
  const { channelId, name } = await findChannel(baseUrl, ref);
  const result = await send(baseUrl, SendChannelMessage.name, { channelId, content });
  const chatIds = result["chatIds"] as string[] | undefined;
  console.log(`sent to ${chatIds?.length ?? 0} bot(s) in "${name}".`);
}

export async function channelHistory(
  channel: string | undefined,
  options: ChannelOptions = {},
): Promise<void> {
  const ref = required(channel, "stelis channel history <channel>");
  const baseUrl = await resolveBaseUrl(options.server);
  const { channelId } = await findChannel(baseUrl, ref);
  const { messages } = await query<{ messages: ChannelMessage[] }>(baseUrl, ReadChannel.name, {
    channelId,
  });
  if (messages.length === 0) {
    console.log("no messages yet.");
    return;
  }
  for (const message of messages) {
    console.log(`${message.from === "bot" ? (message.bot ?? "bot") : "you"}: ${message.content}`);
  }
}

function required(value: string | undefined, usage: string): string {
  const trimmed = value?.trim();
  if (trimmed === undefined || trimmed === "") {
    throw new CliError(`Usage: ${usage}`);
  }
  return trimmed;
}

async function listChannels(baseUrl: string): Promise<ChannelSummary[]> {
  const { channels } = await query<{ channels: ChannelSummary[] }>(baseUrl, ListChannels.name, {});
  return channels;
}

async function findChannel(baseUrl: string, ref: string): Promise<ChannelSummary> {
  const list = await listChannels(baseUrl);
  const channel =
    list.find((candidate) => candidate.channelId === ref) ??
    list.find((candidate) => candidate.name === ref);
  if (channel === undefined) {
    throw new CliError(`No channel "${ref}".`);
  }
  return channel;
}

async function query<T>(baseUrl: string, type: string, input: Record<string, unknown>): Promise<T> {
  const params = new URLSearchParams({ input: JSON.stringify(input) });
  const answer = await request<T>(baseUrl, `/api/queries/${encodeURIComponent(type)}?${params}`);
  if (answer === undefined) {
    throw new CliError(`The server sent no answer to ${type}.`);
  }
  return answer;
}

async function send(
  baseUrl: string,
  type: string,
  payload: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const outcome = await request<CommandOutcome>(baseUrl, "/api/commands?await=1", {
    method: "POST",
    body: { type, payload },
  });
  if (outcome === undefined) {
    throw new CliError(`The server sent no outcome for ${type}.`);
  }
  if (outcome.status === "pending") {
    throw new CliError(`${type} is still running; check \`stelis channels\` before retrying.`);
  }
  if (outcome.status !== "done") {
    throw new CliError(outcome.reason ?? `${type} ${outcome.status}.`);
  }
  return outcome.result ?? {};
}
