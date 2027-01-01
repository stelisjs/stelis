import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { basename, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { shellQuote, type ClaudeAgentConfig } from "stelisjs";

export interface DockerSandboxSpec extends Omit<
  ClaudeAgentConfig,
  "command" | "host" | "prepare"
> {
  /** The folder a session's sandbox holds, given the folder the session works in. Without it, the folder stelis started in. */
  folder?: string | ((cwd: string) => string);
  /** More folders of this machine that every sandbox holds, each at the path it has here. */
  folders?: readonly SandboxFolder[];
  /** What a sandbox's name starts with. Without it, `stelis`. */
  name?: string;
  /** Variables of this machine a session gets, by name. */
  env?: readonly string[];
  /** The Docker Sandboxes CLI. Without it, `sbx` on the PATH. */
  sbx?: string;
}

export interface SandboxFolder {
  path: string;
  readOnly?: boolean;
}

const HOST = "host.docker.internal";

const SESSION_ENV = [
  "STELIS_URL",
  "STELIS_TOKEN",
  "STELIS_RUN_ID",
  "STELIS_CHANNEL_ID",
  "STELIS_CORRELATION_ID",
];

const NODE_MAJOR = "24";

const SCRIPTS = fileURLToPath(new URL("./sandbox/", import.meta.url));

const run = promisify(execFile);

const inside = (folder: string, path: string) =>
  !relative(folder, path).startsWith("..");

/** The `agents.claude` whose sessions run Claude Code in a Docker sandbox, which has the session's folder, the network and nothing else of this machine. */
export function dockerSandbox(spec: DockerSandboxSpec = {}): ClaudeAgentConfig {
  const {
    folder,
    folders = [],
    name = "stelis",
    env = [],
    sbx = "sbx",
    ...claude
  } = spec;
  const named = env.find((each) => !/^[A-Za-z_][A-Za-z0-9_]*$/.test(each));
  if (named !== undefined) {
    throw new Error(`"${named}" in env is not the name of a variable.`);
  }
  const app = process.cwd();
  const more = folders.map(({ path }) => resolve(path));
  const mounts = folders.map(({ path, readOnly }) =>
    readOnly ? `${resolve(path)}:ro` : resolve(path),
  );
  const variables = [...SESSION_ENV, ...env].join(",");

  const folderOf = (cwd = claude.cwd ?? app) =>
    typeof folder === "function" ? folder(cwd) : resolve(folder ?? app);

  const nameOf = (held: string) => {
    const slug = basename(held)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40)
      .replace(/-+$/, "");
    const hash = createHash("sha256")
      .update([held, ...mounts].join("\n"))
      .digest("hex")
      .slice(0, 8);
    return [name, slug, hash].filter((part) => part !== "").join("-");
  };

  async function call(...args: string[]): Promise<string> {
    try {
      const { stdout } = await run(sbx, args, { maxBuffer: 16 * 1024 * 1024 });
      return stdout;
    } catch (error) {
      const failed = error as NodeJS.ErrnoException & { stderr?: string };
      if (failed.code === "ENOENT") {
        throw new Error(
          "Sessions run in a Docker sandbox, and this computer has no `sbx`. Install Docker Sandboxes and sign in with `sbx login`.",
        );
      }
      const said = failed.stderr?.trim().replace(/\s+/g, " ");
      throw new Error(`\`sbx ${args[0]}\` failed${said ? `: ${said}` : "."}`);
    }
  }

  async function make(held: string): Promise<void> {
    const sandbox = nameOf(held);
    const known = (await call("ls", "--quiet")).split("\n");
    if (!known.some((line) => line.trim() === sandbox)) {
      await call(
        "create",
        "--no-progress",
        "--name",
        sandbox,
        "claude",
        held,
        ...mounts,
        ...([held, ...more].some((each) => inside(each, app))
          ? []
          : [`${app}:ro`]),
      );
      await call("policy", "allow", "network", "--sandbox", sandbox, "**");
    }
    await call(
      "exec",
      "--user",
      "root",
      sandbox,
      "sh",
      join(SCRIPTS, "prepare.sh"),
      resolve(app, "node_modules/.bin/stelis"),
      NODE_MAJOR,
    );
  }

  const made = new Map<string, Promise<void>>();

  return {
    ...claude,
    host: HOST,
    command: ({ cwd }) =>
      `sh ${shellQuote(join(SCRIPTS, "run.sh"))} ${shellQuote(sbx)} ${nameOf(folderOf(cwd))} ${variables}`,
    prepare: async ({ cwd }) => {
      const held = folderOf(cwd);
      if (
        cwd !== undefined &&
        ![held, ...more].some((each) => inside(each, cwd))
      ) {
        throw new Error(
          `A session works in "${cwd}", which is outside "${held}", the folder its sandbox holds.`,
        );
      }
      const ready = made.get(held) ?? make(held);
      made.set(held, ready);
      ready.catch(() => made.delete(held));
      await ready;
    },
  };
}
