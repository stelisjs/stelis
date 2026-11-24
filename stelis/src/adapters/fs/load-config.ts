import { existsSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { ConfigError } from "../../core/config/errors/config-errors.js";
import {
  resolveConfig,
  type LoadedConfig,
} from "../../core/config/services/config.js";
import { reason } from "../../shared/reason.js";

export async function loadConfig(dir: string): Promise<LoadedConfig> {
  const configPath = resolveConfigPath(dir);

  let module: { default?: unknown };
  try {
    module = await import(pathToFileURL(configPath).href);
  } catch (cause) {
    throw new ConfigError(configLoadErrorMessage(configPath, cause), { cause });
  }

  return resolveConfig(module.default, configPath);
}

const RUNNING_STELIS_ROOT = resolve(import.meta.dirname, "../../../..");

export function assertSingleStelisCopy(dir: string): void {
  const project = projectStelisRoot(dir);
  if (project === undefined || project === realpathSync(RUNNING_STELIS_ROOT)) {
    return;
  }

  throw new ConfigError(
    `This project imports its own copy of stelis, and the \`stelis\` running here ` +
      `is a different one:\n` +
      `  the project's:  ${project}\n` +
      `  this command's: ${RUNNING_STELIS_ROOT}\n` +
      `A project's handlers and the runtime that starts them have to be the ` +
      `same copy. Run the project's own CLI, \`pnpm stelis\` or \`npx stelisjs\`, or drop ` +
      `the dependency and use a global install alone.`,
  );
}

function projectStelisRoot(dir: string): string | undefined {
  let at = resolve(dir);
  for (;;) {
    const candidate = join(at, "node_modules", "stelisjs");
    if (existsSync(join(candidate, "package.json"))) {
      return realpathSync(candidate);
    }
    const parent = dirname(at);
    if (parent === at) {
      return undefined;
    }
    at = parent;
  }
}

const CONFIG_FILENAMES = [
  "stelis.config.ts",
  "stelis.config.js",
  "config.ts",
  "config.js",
];

function resolveConfigPath(dir: string): string {
  for (const name of CONFIG_FILENAMES) {
    const candidate = resolve(dir, name);
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  throw new ConfigError(
    `No stelis.config.ts, stelis.config.js, config.ts or config.js found in "${dir}".`,
  );
}

const TYPE_STRIPPING_CODES = new Set([
  "ERR_UNKNOWN_FILE_EXTENSION",
  "ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX",
]);

function configLoadErrorMessage(configPath: string, cause: unknown): string {
  const code = (cause as { code?: string } | undefined)?.code;
  const message = reason(cause);

  if (
    configPath.endsWith(".ts") &&
    code !== undefined &&
    TYPE_STRIPPING_CODES.has(code)
  ) {
    return (
      `Failed to load config from "${configPath}": ${message}\n` +
      `Stelis runs a TypeScript config directly via Node's native type stripping, which ` +
      `requires Node >= 24 and erasable-syntax TypeScript only. Check your Node version ` +
      `(\`node --version\`) and that the config uses only type annotations Node can strip ` +
      `(no enums, namespaces, or parameter properties), or use a plain config.js instead.`
    );
  }

  return `Config at "${configPath}" threw while loading: ${message}`;
}
