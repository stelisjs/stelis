import { z } from "zod";
import type { EventLog } from "../../eventsourcing/services/event-log.js";
import type { Envelope } from "../../eventsourcing/definitions/event.js";
import type {
  StepEnd,
  RunHandlerContext,
} from "../../runs/definitions/reaction.js";
import type { RunState } from "../../runs/projections/run-fold.js";
import { UnknownRun } from "../../runs/errors/run-errors.js";
import {
  ReadSessionTitle,
  RunAgentSession,
} from "../../system/commands/stelis-commands.js";
import {
  SessionTurnEnded,
  SessionTurnStarted,
  StepExited,
} from "../../system/events/stelis-events.js";
import { sh } from "../../../shared/shell-quote.js";
import { claudeToolName } from "../../bots/definitions/bot.js";
import {
  claudeCommand,
  prepareSession,
  urlForSession,
  type ClaudeAgentConfig,
} from "../../config/definitions/agents.js";
import {
  sessionTagOf,
  type FolderMcp,
  type SessionEnd,
  type SessionOptions,
  type SessionTag,
} from "../definitions/session.js";

export const SESSION_MCP_SERVER = "stelis";

export const FINISH_STAGE_TOOL = "finishStage";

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
  /** Names of the project's `mcp.tools`, which a call's `tools` may name besides `finishStage`. */
  tools: readonly string[];
  runs: { get(runId: string): RunState | undefined; all(): RunState[] };
  /** Makes a path from the app's root absolute; without it, a path goes to `claude` as it is. */
  appPath?: (path: string) => string;
  /** What every Claude session starts with, its paths absolute. */
  claude?: ClaudeAgentConfig;
  /** Without it, no folder gives a session MCP servers. */
  folderMcp?(folder: string): FolderMcp | undefined;
  /** Without it, sessions keep no title. */
  titles?: SessionTitles;
  /**
   * Milliseconds before the first two title reads of a running session; each later wait is the
   * sum of the two before it, since a title settles as the conversation goes on.
   */
  titleInterval?: number;
}

const TITLE_INTERVAL = 10_000;

export function latestSessionRun(
  runs: readonly RunState[],
  sessionId: string,
): RunState | undefined {
  return runs
    .filter((run) => sessionTagOf(run.tags)?.id === sessionId)
    .sort((a, b) => b.startedPosition - a.startedPosition)[0];
}

/** Starts and resumes Claude Code sessions for handlers and records their turns. */
export class SessionLauncher {
  readonly #log: EventLog;
  readonly #tools: readonly string[];
  readonly #runs: SessionLauncherOptions["runs"];
  readonly #appPath: (path: string) => string;
  readonly #claude: ClaudeAgentConfig;
  readonly #folderMcp: SessionLauncherOptions["folderMcp"];
  readonly #titles: SessionTitles | undefined;
  readonly #titleInterval: number;
  readonly #titled = new Map<string, string>();
  readonly #watches = new Map<string, () => void>();
  #url?: string;

  constructor(options: SessionLauncherOptions) {
    this.#log = options.log;
    this.#tools = options.tools;
    this.#runs = options.runs;
    this.#appPath = options.appPath ?? ((path) => path);
    this.#claude = options.claude ?? {};
    this.#folderMcp = options.folderMcp;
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
    const prompt = options.prompt ?? "";
    const unlisted = options.tools?.find(
      (tool) => tool !== FINISH_STAGE_TOOL && !this.#tools.includes(tool),
    );
    if (unlisted !== undefined) {
      throw new Error(`Tool "${unlisted}" must be listed in mcp.tools.`);
    }
    const claudeRun = this.#claudeSession(options);
    const allowed: SessionAccess = {
      tools: (options.tools ?? []).map((name) => ({ name })),
      flags: [...claudeRun.flags, ...(options.flags ?? [])],
      ...(options.settings === undefined ? {} : { settings: options.settings }),
    };
    const { resume } = options;
    if (resume !== undefined) {
      const previous = latestSessionRun(this.#runs.all(), resume)?.runId;
      if (previous !== undefined) {
        await kill(previous);
      }
    }

    await prepareSession(this.#claude, claudeRun.cwd);
    let started: string | undefined;
    const reached = urlForSession(this.#claude, url, claudeRun.cwd);
    const start = claudeCommand(this.#claude, claudeRun.cwd);
    const claude = (runId: string, ...args: string[]) =>
      sessionCommand(reached, runId, allowed, args, start);
    const ending = await execute({
      cwd: claudeRun.cwd,
      tags: ({ runId }) => {
        const session: SessionTag = {
          id: resume ?? runId,
          ...(prompt ? { prompt } : {}),
          ...claudeRun.options,
        };
        return { ...options.tags, session };
      },
      command: ({ runId }) => {
        started = runId;
        this.#watchTitle(runId);
        return claude(
          runId,
          ...(resume === undefined
            ? ["--session-id", runId]
            : ["--resume", resume]),
          ...(prompt ? [prompt] : []),
        );
      },
      reopen: ({ runId }) => {
        this.#watchTitle(runId);
        return claude(runId, "--resume", resume ?? runId);
      },
      endOn: endsOn(options.endOn ?? SessionTurnEnded.name),
      keepAlive: options.keepAlive ?? true,
    });
    const runId = started!;
    const sessionId = resume ?? runId;
    if (ending.status === "succeeded") {
      const { entry } = ending;
      const message =
        entry && SessionTurnEnded.is(entry) ? entry.payload.message : undefined;
      return { outcome: "done", sessionId, runId, message, entry };
    }
    if (ending.exitCode === undefined) {
      return { outcome: "stopped", sessionId, runId };
    }
    return {
      outcome: ending.exitCode === 0 ? "done" : "failed",
      sessionId,
      runId,
    };
  }

  #claudeSession(session: RunAgentSessionOptions): {
    options: SessionOptions;
    cwd?: string;
    flags: string[];
  } {
    const config = this.#claude;
    const options: SessionOptions = {
      model: session.model ?? config.model,
      effort: session.effort ?? config.effort,
      permissionMode: session.permissionMode ?? config.permissionMode,
    };
    const cwd = session.cwd ?? config.cwd;
    const pluginDirs = [
      ...(config.pluginDirs ?? []),
      ...(session.pluginDirs ?? []).map(this.#appPath),
    ];
    const folder = cwd === undefined ? undefined : this.#folderMcp?.(cwd);
    const mcpConfig = [
      ...(config.mcpConfig ?? []),
      ...(session.mcpConfig ?? []).map(this.#appPath),
      ...(folder === undefined ? [] : [folder.config]),
    ];
    const allowedTools = [
      ...(config.allowedTools ?? []),
      ...(session.allowedTools ?? []),
      ...(folder?.allowedTools ?? []),
    ];
    const { model, effort, permissionMode } = options;
    return {
      options,
      ...(cwd === undefined ? {} : { cwd }),
      flags: [
        ...(model ? ["--model", model] : []),
        ...(effort ? ["--effort", effort] : []),
        ...(permissionMode ? ["--permission-mode", permissionMode] : []),
        ...pluginDirs.flatMap((dir) => ["--plugin-dir", dir]),
        ...mcpConfig.flatMap((file) => ["--mcp-config", file]),
        ...(allowedTools.length === 0
          ? []
          : ["--allowedTools", allowedTools.join(",")]),
      ],
    };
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
    await this.#log.append(
      SessionTurnEnded.create({ runId, sessionId, message }),
      {
        origin: "api",
        runId,
      },
    );
  }

  /** The session's title, and whether it differs from the one last read for `runId`. */
  async readTitle(
    runId: string,
  ): Promise<
    { sessionId: string; title: string; changed: boolean } | undefined
  > {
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

function endsOn(type: string): StepEnd {
  return (entry, { runId }) =>
    entry.type === type &&
    (entry.runId === runId || payloadOf(entry)["runId"] === runId);
}

function payloadOf({ payload }: Envelope): Record<string, unknown> {
  return typeof payload === "object" && payload !== null
    ? (payload as Record<string, unknown>)
    : {};
}

export interface SessionAccess {
  tools: readonly { name: string }[];
  flags: readonly string[];
  settings?: Record<string, unknown>;
}

/** The `claude` command line of a session's run, ending with `args`. */
export function sessionCommand(
  url: string,
  runId: string,
  access: SessionAccess,
  args: readonly string[],
  claude = "claude",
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
        headers: {
          "X-Stelis-Run-Id": runId,
          Authorization: "Bearer ${STELIS_TOKEN:-}",
        },
      },
    },
  };
  const settings = {
    hooks: { UserPromptSubmit: hook("turn-start"), Stop: hook("turn-end") },
    permissions: {
      allow: access.tools.map(({ name }) =>
        claudeToolName(SESSION_MCP_SERVER, name),
      ),
    },
    sandbox: { network: { allowedDomains: [new URL(url).hostname] } },
  };
  const flags = [...access.flags, ...args];
  const merged = merge(access.settings ?? {}, settings);
  return `${claude} ${sh`--mcp-config ${JSON.stringify(mcp)} --settings ${JSON.stringify(merged)} ${flags}`}`;
}

function merge(given: unknown, own: unknown): unknown {
  if (Array.isArray(given) && Array.isArray(own)) {
    return [...given, ...own];
  }
  if (isObject(given) && isObject(own)) {
    const keys = new Set([...Object.keys(given), ...Object.keys(own)]);
    return Object.fromEntries(
      [...keys].map((key) => [
        key,
        key in own ? merge(given[key], own[key]) : given[key],
      ]),
    );
  }
  return own;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
