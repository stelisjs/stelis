import { z } from "zod";
import { toolName } from "../bots/bot.js";
import type { EventLog } from "../events/event-log.js";
import type { Envelope } from "../events/event.js";
import {
  defineStepHandler,
  type HandlerDef,
  type StepEnd,
  type StepHandlerContext,
} from "../runs/reaction.js";
import type { RunState } from "../runs/run-fold.js";
import { UnknownRun } from "../runs/errors.js";
import { RunAgentSession, SessionTurnEnded, SessionTurnStarted } from "../system/stelis-events.js";
import { sh } from "../../shared/shell-quote.js";
import {
  fillPrompt,
  sessionTagOf,
  type SessionEnd,
  type SessionOptions,
  type SessionTag,
  type SessionTypeDef,
} from "./session-type.js";
import type { SessionTypeRegistry } from "./session-type-registry.js";

export const SESSION_MCP_SERVER = "stelis";

export type RunAgentSessionOptions = z.infer<typeof RunAgentSession.schema>;

const hookInput = z.looseObject({
  session_id: z.string().optional(),
  last_assistant_message: z.string().optional(),
});

export interface SessionLauncherOptions {
  log: EventLog;
  types: SessionTypeRegistry;
  runs: { get(runId: string): RunState | undefined; all(): RunState[] };
}

/** Starts and resumes Claude Code sessions for handlers and records their turns. */
export class SessionLauncher {
  readonly #log: EventLog;
  readonly #types: SessionTypeRegistry;
  readonly #runs: SessionLauncherOptions["runs"];
  #url?: string;

  constructor(options: SessionLauncherOptions) {
    this.#log = options.log;
    this.#types = options.types;
    this.#runs = options.runs;
  }

  serveAt(url: string): void {
    this.#url = url;
  }

  async run(
    { execute, kill }: Pick<StepHandlerContext, "execute" | "kill">,
    options: RunAgentSessionOptions,
  ): Promise<SessionEnd> {
    const url = this.#url;
    if (url === undefined) {
      throw new Error("Sessions start once the server is listening.");
    }
    const type = this.#types.type(options.sessionType);
    const { config } = this.#types.settings(type.id);
    const chosen: SessionOptions = {
      model: options.model ?? config.model,
      effort: options.effort ?? config.effort,
      permissionMode: options.permissionMode ?? config.permissionMode,
    };
    const prompt =
      options.prompt ??
      fillPrompt(config.prompt.trimEnd(), options.values ?? {}, `The ${type.id} prompt`);
    const { resume } = options;
    if (resume !== undefined) {
      const previous = this.latestRun(resume);
      if (previous !== undefined) {
        await kill(previous);
      }
    }

    let started: string | undefined;
    const claude = (runId: string, ...args: string[]) =>
      sessionCommand(url, runId, type, chosen, args);
    const ending = await execute({
      cwd: options.cwd,
      tags: ({ runId }) => {
        const session: SessionTag = {
          id: resume ?? runId,
          type: type.id,
          ...(prompt ? { prompt } : {}),
          ...chosen,
        };
        return { ...options.tags, session };
      },
      command: ({ runId }) => {
        started = runId;
        return claude(
          runId,
          ...(resume === undefined ? ["--session-id", runId] : ["--resume", resume]),
          ...(prompt ? [prompt] : []),
        );
      },
      reopen: ({ runId }) => claude(runId, "--resume", resume ?? runId),
      endOn: endsOn(options.endOn ?? SessionTurnEnded.name),
      keepAlive: true,
    });
    const runId = started!;
    const sessionId = resume ?? runId;
    if (ending.status === "succeeded") {
      const { entry } = ending;
      const message = entry && SessionTurnEnded.is(entry) ? entry.payload.message : undefined;
      return { outcome: "done", sessionId, runId, message, entry };
    }
    if (ending.exitCode === undefined) {
      return { outcome: "stopped", sessionId, runId };
    }
    return { outcome: ending.exitCode === 0 ? "done" : "failed", sessionId, runId };
  }

  /** The newest run of a session, which is the one whose process a resume replaces. */
  latestRun(sessionId: string): string | undefined {
    return this.#runs
      .all()
      .filter((run) => sessionTagOf(run.tags)?.id === sessionId)
      .sort((a, b) => b.startedPosition - a.startedPosition)[0]?.runId;
  }

  async startTurn(runId: string): Promise<void> {
    const sessionId = this.#sessionOf(runId);
    await this.#log.append(SessionTurnStarted.create({ runId, sessionId }), {
      origin: "api",
      runId,
    });
  }

  async endTurn(runId: string, input: unknown): Promise<void> {
    const sessionId = this.#sessionOf(runId);
    const { last_assistant_message: message } = hookInput.parse(input ?? {});
    await this.#log.append(SessionTurnEnded.create({ runId, sessionId, message }), {
      origin: "api",
      runId,
    });
  }

  #sessionOf(runId: string): string {
    const run = this.#runs.get(runId);
    const session = run && sessionTagOf(run.tags);
    if (!session) {
      throw new UnknownRun(runId);
    }
    return session.id;
  }
}

/** Runs a session through its launcher, any number at once. */
export function runAgentSessionHandler(launcher: Pick<SessionLauncher, "run">): HandlerDef {
  return defineStepHandler({
    trigger: RunAgentSession,
    concurrency: { limit: Infinity },
    handler: async ({ payload }, ctx) => ({ ...(await launcher.run(ctx, payload)) }),
  });
}

function endsOn(type: string): StepEnd {
  return (entry, { runId }) =>
    entry.type === type && (entry.runId === runId || payloadOf(entry)["runId"] === runId);
}

function payloadOf({ payload }: Envelope): Record<string, unknown> {
  return typeof payload === "object" && payload !== null
    ? (payload as Record<string, unknown>)
    : {};
}

function optionFlags({ model, effort, permissionMode }: SessionOptions): string[] {
  return [
    ...(model ? ["--model", model] : []),
    ...(effort ? ["--effort", effort] : []),
    ...(permissionMode ? ["--permission-mode", permissionMode] : []),
  ];
}

/** The `claude` command line of a session's run, ending with `args`. */
export function sessionCommand(
  url: string,
  runId: string,
  type: SessionTypeDef,
  options: SessionOptions,
  args: readonly string[],
): string {
  const hook = (path: string) => [
    { hooks: [{ type: "http", url: `${url}/api/runs/${runId}/${path}` }] },
  ];
  const mcp = {
    mcpServers: {
      [SESSION_MCP_SERVER]: {
        type: "http",
        url: `${url}/mcp`,
        headers: { "X-Stelis-Run-Id": runId },
      },
    },
  };
  const settings = {
    hooks: { UserPromptSubmit: hook("turn-start"), Stop: hook("turn-end") },
    permissions: {
      allow: type.tools.map((tool) => `mcp__${SESSION_MCP_SERVER}__${toolName(tool)}`),
    },
    sandbox: { network: { allowedDomains: [new URL(url).hostname] } },
  };
  const flags = [...optionFlags(options), ...type.flags, ...args];
  return sh`claude --mcp-config ${JSON.stringify(mcp)} --settings ${JSON.stringify(settings)} ${flags}`;
}
