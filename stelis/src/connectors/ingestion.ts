import { ConcurrencyError } from "../event-store/event-store.js";
import type { EventDef, PendingEvent } from "../event-store/event.js";
import type { EventLog } from "../event-store/event-log.js";
import {
  ConnectorChannelInitialized,
  ConnectorCheckpointAdvanced,
  ConnectorConversationDiscovered,
} from "../stelisEvents.js";

export interface ConnectorBoundary {
  messageId?: string;
  timestamp: string;
  includeMessage?: boolean;
}

export interface ConnectorPosition {
  initialized?: ConnectorBoundary;
  checkpoint?: ConnectorBoundary;
}

function part(value: string): string {
  return encodeURIComponent(value);
}

export function connectorOrigin(connectionId: string): string {
  return `connector:${connectionId}`;
}

export function receiptStreamId(
  connectionId: string,
  subscriptionId: string,
  channelId: string,
  messageId: string,
): string {
  return `stelis.connector.receipt/${part(connectionId)}/${part(subscriptionId)}/${part(channelId)}/${part(messageId)}`;
}

export function checkpointStreamId(
  connectionId: string,
  subscriptionId: string,
  channelId: string,
): string {
  return `stelis.connector.checkpoint/${part(connectionId)}/${part(subscriptionId)}/${part(channelId)}`;
}

function conversationsStreamId(connectionId: string, subscriptionId: string): string {
  return `stelis.connector.conversations/${part(connectionId)}/${part(subscriptionId)}`;
}

export class ConnectorIngestion {
  readonly #log: EventLog;

  constructor(log: EventLog) {
    this.#log = log;
  }

  async importOnce(
    connectionId: string,
    subscriptionId: string,
    channelId: string,
    messageId: string,
    definition: EventDef,
    payload: unknown,
  ): Promise<boolean> {
    let pending: PendingEvent;
    try {
      pending = definition.create(payload);
    } catch (cause) {
      throw new Error(
        `Connector "${connectionId}" produced an invalid payload for subscription "${subscriptionId}".`,
        { cause },
      );
    }

    try {
      await this.#log.append(pending, {
        origin: connectorOrigin(connectionId),
        streamId: receiptStreamId(connectionId, subscriptionId, channelId, messageId),
        expectedVersion: 0,
      });
      return true;
    } catch (error) {
      if (error instanceof ConcurrencyError) return false;
      throw error;
    }
  }

  async position(
    connectionId: string,
    subscriptionId: string,
    channelId: string,
  ): Promise<ConnectorPosition> {
    const position: ConnectorPosition = {};
    for await (const event of this.#log.read({
      streamId: checkpointStreamId(connectionId, subscriptionId, channelId),
      types: [ConnectorChannelInitialized.name, ConnectorCheckpointAdvanced.name],
    })) {
      if (ConnectorChannelInitialized.is(event)) position.initialized = event.payload.boundary;
      if (ConnectorCheckpointAdvanced.is(event)) position.checkpoint = event.payload.boundary;
    }
    return position;
  }

  async initialize(
    connectionId: string,
    subscriptionId: string,
    channelId: string,
    boundary: ConnectorBoundary,
  ): Promise<void> {
    try {
      await this.#log.append(
        ConnectorChannelInitialized.create({
          connectionId,
          subscriptionId,
          channelId,
          boundary,
        }),
        {
          origin: connectorOrigin(connectionId),
          streamId: checkpointStreamId(connectionId, subscriptionId, channelId),
          expectedVersion: 0,
        },
      );
    } catch (error) {
      if (!(error instanceof ConcurrencyError)) throw error;
    }
  }

  async advanceCheckpoint(
    connectionId: string,
    subscriptionId: string,
    channelId: string,
    boundary: ConnectorBoundary,
  ): Promise<void> {
    await this.#log.append(
      ConnectorCheckpointAdvanced.create({
        connectionId,
        subscriptionId,
        channelId,
        boundary,
      }),
      {
        origin: connectorOrigin(connectionId),
        streamId: checkpointStreamId(connectionId, subscriptionId, channelId),
      },
    );
  }

  async discoverConversation(
    connectionId: string,
    subscriptionId: string,
    channelId: string,
    userId: string,
  ): Promise<void> {
    const streamId = `${conversationsStreamId(connectionId, subscriptionId)}/${part(channelId)}`;
    try {
      await this.#log.append(
        ConnectorConversationDiscovered.create({
          connectionId,
          subscriptionId,
          channelId,
          userId,
        }),
        { origin: connectorOrigin(connectionId), streamId, expectedVersion: 0 },
      );
    } catch (error) {
      if (!(error instanceof ConcurrencyError)) throw error;
    }
  }

  async conversations(
    connectionId: string,
    subscriptionId: string,
  ): Promise<Map<string, string>> {
    const found = new Map<string, string>();
    for await (const event of this.#log.read({
      streamIdPrefix: `${conversationsStreamId(connectionId, subscriptionId)}/`,
      types: [ConnectorConversationDiscovered.name],
    })) {
      if (ConnectorConversationDiscovered.is(event)) {
        found.set(event.payload.channelId, event.payload.userId);
      }
    }
    return found;
  }
}
