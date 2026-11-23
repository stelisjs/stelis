import type { EventKind } from "../../../core/eventsourcing/definitions/event.js";
import type { Access } from "../../../core/eventsourcing/services/access.js";
import type { EventLog } from "../../../core/eventsourcing/services/event-log.js";
import type { SessionTerminals } from "../../../core/runs/services/terminals.js";
import {
  isTokenProtocol,
  LIVE_STREAM_PROTOCOL,
  protocolToken,
  type LiveRequest,
} from "../../../shared/live-stream.js";
import type { AccessOf } from "./access.js";
import { HttpError } from "./errors.js";
import type { AllowedOrigin } from "./origins.js";
import { fromQuery, kindsOf } from "./parse.js";
import type { SocketSession, TextSocket } from "./socket-session.js";

const INTERNAL_ERROR = 1011;

export interface AdmitStreamDeps {
  accessOf: AccessOf;
  allowedOrigin: AllowedOrigin;
  checksTokens: boolean;
}

export interface StreamAdmission {
  role?: string;
  kinds?: EventKind[];
  fromPosition: number;
  snapshot?: string;
  resumed?: true;
  terminals?: true;
}

export interface AdmittedStream {
  admission: StreamAdmission;
  access: Access;
  protocol?: string;
}

export interface StreamStart {
  position: number;
  states: string;
}

export interface OpenStreamDeps {
  log: EventLog;
  access: Access;
  start?: StreamStart | Promise<StreamStart | undefined>;
  sessions?: SessionTerminals;
  save?(admission: StreamAdmission): void;
}

export interface AdmittedSocket {
  access: Access;
  protocol?: string;
}

export async function admitSocket(
  request: Request,
  deps: AdmitStreamDeps,
): Promise<Response | AdmittedSocket> {
  const offered = (request.headers.get("sec-websocket-protocol") ?? "")
    .split(",")
    .map((protocol) => protocol.trim())
    .filter((protocol) => protocol !== "");
  const tokens = offered.filter(isTokenProtocol);
  const token = tokens.length === 1 ? protocolToken(tokens[0]!) : undefined;
  if (tokens.length > 0 && token === undefined) {
    return refusal(401);
  }
  const origin = request.headers.get("origin") ?? undefined;
  const host = request.headers.get("host") ?? undefined;
  const foreign = origin !== undefined && !deps.allowedOrigin(origin, host);
  if (foreign && (token === undefined || !deps.checksTokens)) {
    return refusal(403);
  }
  const headers = new Headers(request.headers);
  if (token !== undefined) {
    headers.delete("cookie");
    headers.set("authorization", `Bearer ${token}`);
    headers.set(
      "sec-websocket-protocol",
      offered.filter((protocol) => !isTokenProtocol(protocol)).join(", "),
    );
  }
  const access = await deps
    .accessOf({ url: request.url, headers })
    .catch(() => undefined);
  if (access === undefined) {
    return refusal(401);
  }
  return {
    access,
    ...(offered.includes(LIVE_STREAM_PROTOCOL)
      ? { protocol: LIVE_STREAM_PROTOCOL }
      : {}),
  };
}

export async function admitStream(
  request: Request,
  deps: AdmitStreamDeps,
): Promise<Response | AdmittedStream> {
  let admission: StreamAdmission;
  try {
    admission = streamAdmission(new URL(request.url));
  } catch (error) {
    return refusal(error instanceof HttpError ? error.status : 400);
  }
  const admitted = await admitSocket(request, deps);
  if (admitted instanceof Response) {
    return admitted;
  }
  const { access } = admitted;
  return {
    ...admitted,
    admission: {
      ...admission,
      ...(access.role === undefined ? {} : { role: access.role }),
    },
  };
}

export function openStream(
  socket: TextSocket,
  admission: StreamAdmission,
  deps: OpenStreamDeps,
): SocketSession {
  const { access } = deps;
  const controller = new AbortController();
  let unwatch: (() => void) | undefined;
  let current = admission;
  if (current.terminals && access.role === undefined) {
    unwatch = watchTerminals(socket, deps.sessions);
  }
  void (async () => {
    try {
      const start = await deps.start;
      if (start !== undefined) {
        await socket.send(
          `{"type":"snapshot","position":${start.position},"states":${start.states}}`,
        );
      }
      for await (const event of deps.log.readThenLive({
        fromPosition: start?.position ?? admission.fromPosition,
        kinds: admission.kinds,
        signal: controller.signal,
        ...(admission.resumed
          ? {}
          : {
              onCaughtUp: () =>
                void socket.send(JSON.stringify({ type: "caught-up" })),
            }),
      })) {
        if (access.reads(event)) {
          await socket.send(JSON.stringify({ type: "event", event }));
        }
      }
    } catch {
      if (!controller.signal.aborted) {
        socket.close(INTERNAL_ERROR);
      }
    }
  })();
  return {
    message(text) {
      const request = parseRequest(text);
      if (request === undefined || access.role !== undefined) {
        return;
      }
      if (!request.watch) {
        unwatch?.();
        unwatch = undefined;
      } else if (unwatch === undefined) {
        unwatch = watchTerminals(socket, deps.sessions);
      }
      const { terminals: _, ...rest } = current;
      current = request.watch ? { ...rest, terminals: true } : rest;
      deps.save?.(current);
    },
    closed() {
      controller.abort();
      unwatch?.();
    },
  };
}

function streamAdmission(url: URL): StreamAdmission {
  const params = url.searchParams;
  const from = fromQuery(params.get("from") ?? undefined);
  const kinds = kindsOf(params.getAll("kinds"));
  const snapshot = params.get("snapshot") ?? undefined;
  return {
    fromPosition: from ?? 0,
    ...(kinds === undefined ? {} : { kinds }),
    ...(from === undefined && snapshot !== undefined ? { snapshot } : {}),
  };
}

function refusal(status: number): Response {
  return new Response(null, { status });
}

function watchTerminals(
  socket: TextSocket,
  sessions: SessionTerminals | undefined,
): () => void {
  let queued = false;
  const publish = () => {
    queued = false;
    void socket.send(
      JSON.stringify({
        type: "terminals",
        terminals: sessions?.snapshot() ?? [],
      }),
    );
  };
  const unsubscribe = sessions?.onChange(() => {
    if (!queued) {
      queued = true;
      queueMicrotask(publish);
    }
  });
  publish();
  return () => unsubscribe?.();
}

function parseRequest(raw: string): LiveRequest | undefined {
  try {
    const body = JSON.parse(raw) as Partial<LiveRequest> | null;
    return body?.type === "terminals" && typeof body.watch === "boolean"
      ? { type: "terminals", watch: body.watch }
      : undefined;
  } catch {
    return undefined;
  }
}
