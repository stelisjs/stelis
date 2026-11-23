import { z } from "zod";
import type { RemoteTerminals } from "../../../core/runs/services/remote-terminals.js";
import type { TerminalHost } from "../../../core/runs/services/terminals.js";
import type { SocketSession, TextSocket } from "./socket-session.js";

export const TERMINAL_PATH = /^\/api\/runs\/([^/?#]+)\/terminal$/;

const terminalMessage = z.union([
  z.object({ type: z.literal("input"), data: z.string() }),
  z.object({ type: z.literal("resize"), cols: z.number(), rows: z.number() }),
]);

export type TerminalMessage = z.infer<typeof terminalMessage>;

export interface TerminalAdmission {
  runId: string;
  attachId?: string;
}

export interface TerminalSessionDeps {
  terminals: Pick<RemoteTerminals, "open">;
  keys: Pick<TerminalHost, "input" | "resize">;
  save(admission: TerminalAdmission): void;
}

export function terminalRunId(path: string): string | undefined {
  const match = TERMINAL_PATH.exec(path);
  if (match === null) {
    return undefined;
  }
  try {
    return decodeURIComponent(match[1]!);
  } catch {
    return undefined;
  }
}

export function terminalSession(
  socket: TextSocket,
  admission: TerminalAdmission,
  deps: TerminalSessionDeps,
): SocketSession {
  const { runId } = admission;
  const attached = deps.terminals.open(
    runId,
    (chunk) => void socket.send(chunk),
    admission.attachId,
  );
  if (admission.attachId === undefined) {
    deps.save({ runId, attachId: attached.attachId });
  }
  return {
    message(text) {
      const message = parseTerminalMessage(text);
      if (message?.type === "input") {
        deps.keys.input(runId, message.data);
      } else if (message !== undefined) {
        deps.keys.resize(runId, message.cols, message.rows);
      }
    },
    closed() {
      attached.close();
    },
  };
}

export function parseTerminalMessage(raw: string): TerminalMessage | undefined {
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return undefined;
  }
  const parsed = terminalMessage.safeParse(body);
  return parsed.success ? parsed.data : undefined;
}
