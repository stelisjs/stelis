import { z } from "zod";
import { toolName } from "../bots/bot.js";
import type { EventLog } from "../events/event-log.js";
import type { Envelope } from "../events/event.js";
import {
  defineHandler,
  defineRunHandler,
  type HandlerDef,
  type StepEnd,
  type RunHandlerContext,
} from "../runs/reaction.js";
import type { RunState } from "../runs/run-fold.js";
import { UnknownRun } from "../runs/errors.js";
import {
  ReadSessionTitle,
  RunAgentSession,
  SessionTitled,
  SessionTurnEnded,
  SessionTurnStarted,
  StepExited,
} from "../system/stelis-events.js";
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

/** Where the titles Claude Code gives its sessions are read from. */
export interface SessionTitles {
  title(sessionId: string): Promise<string | undefined>;
}

export interface SessionLauncherOptions {
  log: EventLog;
  types: SessionTypeRegistry;
  runs: { get(runId: string): RunState | undefined; all(): RunState[] };
  /** Without it, sessions keep no title. */
  titles?: SessionTitles;
  /**
   * Milliseconds before the first two title reads of a running session; each later wait is the
   * sum of the two before it, since a title settles as the conversation goes on.
   */
  titleInterval?: number;
}

const TITLE_INTERVAL = 10_000;

/** Starts and resumes Claude Code sessions for handlers and records their turns. */
export class SessionLauncher {
  readonly #log: EventLog;
  readonly #types: SessionTypeRegistry;
  readonly #runs: SessionLauncherOptions["runs"];
  readonly #titles: SessionTitles | undefined;
  readonly #titleInterval: number;
  readonly #titled = new Map<string, string>();
  readonly #watches = new Map<string, () => void>();
  #url?: string;

  constructor(options: SessionLauncherOptions) {
    this.#log = options.log;
    this.#types = options.types;
    this.#runs = options.runs;
    this.#titles = options.titles;
    this.#titleInterval = options.titleInterval ?? TITLE_INTERVAL;
  }

  serveAt(url: string): void {
    this.#url = url;
  }

  async run(
    { execute, kill }: Pick<RunHandlerContext, "execute" | "kill">,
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
        return { session };
      },
      command: ({ runId }) => {
        started = runId;
        this.#watchTitle(runId);
        return claude(
          runId,
          ...(resume === undefined ? ["--session-id", runId] : ["--resume", resume]),
          ...(prompt ? [prompt] : []),
        );
      },
      reopen: ({ runId }) => {
        this.#watchTitle(runId);
        return claude(runId, "--resume", resume ?? runId);
      },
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

  /** The machine that ran the session's newest run, where a resume must run too. */
  sessionMachine(sessionId: string): string | undefined {
    const runId = this.latestRun(sessionId);
    return runId === undefined ? undefined : this.#runs.get(runId)?.machine;
  }

  runMachine(runId: string): string | undefined {
    return this.#runs.get(runId)?.machine;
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

  /** The session's title, and whether it differs from the one last read for `runId`. */
  async readTitle(
    runId: string,
  ): Promise<{ sessionId: string; title: string; changed: boolean } | undefined> {
    const sessionId = this.#sessionOf(runId);
    const title = await this.#titles?.title(sessionId);
    if (title === undefined) {
      return undefined;
    }
    const changed = this.#titled.get(runId) !== title;
    this.#titled.set(runId, title);
    return { sessionId, title, changed };
  }

  /** Stops every scheduled title read. */
  stop(): void {
    for (const unwatch of [...this.#watches.values()]) {
      unwatch();
    }
  }

  #watchTitle(runId: string): void {
    if (this.#titles === undefined || this.#watches.has(runId)) {
      return;
    }
    const read = () => {
      void this.#log
        .append(ReadSessionTitle.create({ runId }), { origin: "stelis", runId })
        .catch(() => undefined);
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const after = (wait: number, then: number) => {
      timer = setTimeout(() => {
        read();
        after(then, wait + then);
      }, wait);
    };
    after(this.#titleInterval, this.#titleInterval);
    const unsubscribe = this.#log.subscribe((entry) => {
      if (SessionTurnEnded.is(entry) && entry.payload.runId === runId) {
        read();
      } else if (StepExited.is(entry) && entry.payload.runId === runId) {
        unwatch();
        read();
      }
    });
    const unwatch = () => {
      clearTimeout(timer);
      unsubscribe();
      this.#watches.delete(runId);
    };
    this.#watches.set(runId, unwatch);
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
export function runAgentSessionHandler(
  launcher: Pick<SessionLauncher, "run" | "sessionMachine">,
): HandlerDef {
  return defineRunHandler({
    trigger: RunAgentSession,
    concurrency: { limit: Infinity },
    machine: ({ payload: { resume } }) =>
      resume === undefined ? undefined : launcher.sessionMachine(resume),
    handler: async ({ payload }, ctx) => ({ ...(await launcher.run(ctx, payload)) }),
  });
}

/** Records the title Claude Code gave a session's run whenever it changes. */
export function readSessionTitleHandler(
  launcher: Pick<SessionLauncher, "readTitle" | "runMachine">,
): HandlerDef {
  return defineHandler({
    trigger: ReadSessionTitle,
    concurrency: { limit: 1, key: ({ payload }) => payload.runId },
    runsOn: "machine",
    machine: ({ payload: { runId } }) => launcher.runMachine(runId),
    handler: async ({ payload: { runId } }, { emit }) => {
      const read = await launcher.readTitle(runId);
      if (read === undefined) {
        return {};
      }
      const { sessionId, title, changed } = read;
      if (changed) {
        await emit(SessionTitled.create({ runId, sessionId, title }));
      }
      return { title };
    },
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
    {
      hooks: [
        {
          type: "http",
          url: `${url}/api/runs/${runId}/${path}`,
          headers: { Authorization: "Bearer $STELIS_TOKEN" },
          allowedEnvVars: ["STELIS_TOKEN"],
        },
      ],
    },
  ];
  const mcp = {
    mcpServers: {
      [SESSION_MCP_SERVER]: {
        type: "http",
        url: `${url}/mcp`,
        headers: { "X-Stelis-Run-Id": runId, Authorization: "Bearer ${STELIS_TOKEN:-}" },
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
