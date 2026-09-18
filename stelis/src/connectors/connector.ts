import type { z } from "zod";
import { systemEvent, type EventDef } from "../event-store/event.js";
import type { EventLog } from "../event-store/event-log.js";

export interface ConnectorSource {
  readonly connector: Connector;
  readonly connectionId: string;
  readonly provider: string;
  readonly subscriptionId: string;
  readonly definition: unknown;
}

export interface ConnectorTriggerDef<
  Name extends string = string,
  Schema extends z.ZodType = z.ZodType,
> extends EventDef<Name, Schema> {
  readonly source: ConnectorSource;
}

export interface ConnectorDiagnostic {
  level: "info" | "error";
  connectorId: string;
  status:
    | "connecting"
    | "connected"
    | "catching-up"
    | "ready"
    | "channel-error"
    | "gateway-error"
    | "stopped";
  message: string;
  subscriptionId?: string;
  channelId?: string;
}

export interface ConnectorStartContext {
  log: EventLog;
  subscriptions: readonly ConnectorTriggerDef[];
  diagnostic(diagnostic: ConnectorDiagnostic): void;
}

export interface Connector {
  readonly id: string;
  readonly provider: string;
  start(context: ConnectorStartContext): Promise<void>;
  stop(): Promise<void>;
  // Declared by a connector that can speak back into a channel it subscribes to.
  send?(message: { channelId: string; content: string }): Promise<string>;
}

export function connectorEvent<Name extends string, Schema extends z.ZodType>(
  name: Name,
  schema: Schema,
  source: ConnectorSource,
): ConnectorTriggerDef<Name, Schema> {
  return Object.assign(systemEvent(name, schema), { source });
}

export function isConnectorTrigger(value: unknown): value is ConnectorTriggerDef {
  const source = (value as { source?: Partial<ConnectorSource> } | undefined)?.source;
  return (
    source !== undefined &&
    typeof source.connectionId === "string" &&
    typeof source.subscriptionId === "string" &&
    typeof source.provider === "string" &&
    typeof source.connector?.start === "function"
  );
}

export function connectorEventName(
  provider: string,
  connectionId: string,
  subscriptionId: string,
): string {
  return ["stelis", "connector", provider, connectionId, subscriptionId]
    .map((segment) => encodeURIComponent(segment).replaceAll(".", "%2E"))
    .join(".");
}
