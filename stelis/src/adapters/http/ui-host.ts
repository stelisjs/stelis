import { existsSync, statSync } from "node:fs";
import {
  createServer as createHttpServer,
  type Server,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import { createRequire } from "node:module";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { InlineConfig, Plugin, ViteDevServer } from "vite";
import { importAtRuntime } from "../../shared/import-at-runtime.js";
import { reason } from "../../shared/reason.js";
import { SERVED_UI, type ServedUiSettings } from "../../shared/served-ui.js";
import type { UiEntry } from "../../core/config/services/config.js";

const HOST = "127.0.0.1";

const STELIS_ROOT = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../../..",
);

const REACT_CLIENT = new URL("../../react/index.js", import.meta.url);

export interface UiHostOptions {
  uis: readonly UiEntry[];
  projectRoot: string;
  stelisUrl: string;
  warn?(message: string): void;
}

export interface ServedUi {
  appName: string;
  port: number;
}

/**
 * Serves `config.ui` for the lifetime of `stelis start`. `start` binds the ports
 * and returns; the Vite servers come up behind them, so a UI that takes seconds
 * to start, or never starts, does not hold up the boot.
 */
export class UiHost {
  readonly #options: UiHostOptions;
  readonly #warn: (message: string) => void;
  #running: RunningUi[] = [];

  constructor(options: UiHostOptions) {
    this.#options = options;
    this.#warn = options.warn ?? (() => {});
  }

  async start(): Promise<ServedUi[]> {
    if (this.#options.uis.length === 0) {
      return [];
    }

    for (const [index, entry] of this.#options.uis.entries()) {
      const ui = await this.#startUi(entry, index);
      if (ui) {
        this.#running.push(ui);
      }
    }
    return this.#running.map(({ appName, port }) => ({ appName, port }));
  }

  async stop(): Promise<void> {
    const running = this.#running;
    this.#running = [];
    for (const ui of running) {
      try {
        await ui.close();
      } catch (err) {
        this.#warn(`Could not stop the "${ui.appName}" UI: ${reason(err)}`);
      }
    }
  }

  async #startUi(
    entry: UiEntry,
    index: number,
  ): Promise<RunningUi | undefined> {
    const { appName, root, problem } = resolveUiEntrypoint(
      entry.entrypoint,
      this.#options.projectRoot,
    );
    if (problem) {
      this.#warn(`UI "${appName}" is unavailable: ${problem}`);
    }

    const server = createHttpServer((req, res) => {
      void creating.then((vite) => {
        if (!vite) {
          sendUnavailable(res, appName, problem);
          return;
        }
        try {
          vite.middlewares(req, res);
        } catch (err) {
          this.#warn(
            `UI "${appName}" failed to serve ${req.url}: ${reason(err)}`,
          );
          sendUnavailable(res, appName);
        }
      });
    });

    const creating =
      root === undefined
        ? Promise.resolve(undefined)
        : this.#createViteServer(root, appName, index, server, entry).catch(
            (err) => {
              this.#warn(`UI "${appName}" failed to start: ${reason(err)}`);
              return undefined;
            },
          );

    let port: number;
    try {
      port = await listen(server, entry.port);
      server.on("error", (err) =>
        this.#warn(`UI "${appName}" server error: ${reason(err)}`),
      );
    } catch (err) {
      this.#warn(
        `UI "${appName}" could not bind port ${entry.port}: ${reason(err)}`,
      );
      void creating.then((vite) => vite?.close());
      return undefined;
    }

    return {
      appName,
      port,
      close: async () => {
        await (await creating)?.close();
        await closeHttp(server);
      },
    };
  }

  async #createViteServer(
    root: string,
    appName: string,
    index: number,
    server: Server,
    entry: UiEntry,
  ): Promise<ViteDevServer> {
    const { createServer } =
      await importAtRuntime<typeof import("vite")>("vite");
    const stelisUrl = process.env.VITE_STELIS_URL ?? this.#options.stelisUrl;
    return await createServer({
      ...uiViteConfig(root, appName, servedSettings(entry, stelisUrl)),
      appType: "spa",
      cacheDir: join(
        this.#options.projectRoot,
        "node_modules",
        ".vite",
        `stelis-ui-${index}-${appName}`,
      ),
      server: {
        middlewareMode: true,
        hmr: { server },
        fs: { allow: [root, this.#options.projectRoot, STELIS_ROOT] },
      },
    });
  }
}

interface RunningUi extends ServedUi {
  close(): Promise<void>;
}

export function servedSettings(entry: UiEntry, url?: string): ServedUiSettings {
  return {
    ...(url !== undefined && { url }),
    ...(entry.statusBar && { statusBar: entry.statusBar }),
    ...(entry.snapshots && { snapshot: entry.entrypoint }),
  };
}

export function uiViteConfig(
  root: string,
  appName: string,
  settings: ServedUiSettings,
): InlineConfig {
  return {
    root,
    configFile: false,
    plugins: [servedUiScript(settings)],
    resolve: {
      alias: [
        { find: /^stelisjs\/react$/, replacement: fileURLToPath(REACT_CLIENT) },
        {
          find: /^stelisjs\/react\/chat\.css$/,
          replacement: fileURLToPath(new URL("./chat.css", REACT_CLIENT)),
        },
      ],
      dedupe: ["react", "react-dom"],
    },
    define: {
      "import.meta.env.VITE_STELIS_APP": JSON.stringify(appName),
      "import.meta.env.VITE_STELIS_URL":
        settings.url === undefined ? "undefined" : JSON.stringify(settings.url),
    },
    logLevel: "warn",
  };
}

function servedUiScript(settings: ServedUiSettings): Plugin {
  return {
    name: "stelis:served-ui",
    transformIndexHtml: () => [
      {
        tag: "script",
        children: `globalThis[${JSON.stringify(SERVED_UI)}] = ${JSON.stringify(settings)};`,
        injectTo: "head-prepend",
      },
    ],
  };
}

export interface ResolvedUiEntrypoint {
  appName: string;
  root?: string;
  problem?: string;
}

/**
 * Turns a `config.ui` entrypoint into a Vite root. Relative and absolute paths
 * are taken against the project; anything else is a package specifier looked up
 * through `node_modules`, which is how a UI that ships inside a package is found.
 *
 * An entrypoint that does not resolve is reported rather than thrown: one broken
 * UI entry must not stop `stelis start`.
 */
export function resolveUiEntrypoint(
  entrypoint: string,
  projectRoot: string,
): ResolvedUiEntrypoint {
  const appName = appNameOf(entrypoint);
  const isPath = entrypoint.startsWith(".") || isAbsolute(entrypoint);
  const root = isPath
    ? resolve(projectRoot, entrypoint)
    : resolvePackageDir(entrypoint, projectRoot);

  if (root === undefined || !isDirectory(root)) {
    return {
      appName,
      problem: isPath
        ? `"${entrypoint}" is not a directory in ${projectRoot}.`
        : `"${entrypoint}" was not found in node_modules. Is the package that ships it installed?`,
    };
  }
  if (!existsSync(join(root, "index.html"))) {
    return {
      appName,
      problem: `"${entrypoint}" resolved to ${root}, which has no index.html. A UI entrypoint is a Vite root.`,
    };
  }
  return { appName, root };
}

function appNameOf(entrypoint: string): string {
  const segments = entrypoint
    .split(/[/\\]/)
    .filter((segment) => segment !== "" && segment !== ".");
  return segments[segments.length - 1] ?? "ui";
}

function resolvePackageDir(
  specifier: string,
  from: string,
): string | undefined {
  const exported = exportedUiRoot(specifier, from);
  if (exported !== undefined) {
    return exported;
  }

  let dir = resolve(from);
  while (true) {
    const candidate = join(dir, "node_modules", specifier);
    if (isDirectory(candidate)) {
      return candidate;
    }
    const parent = dirname(dir);
    if (parent === dir) {
      return undefined;
    }
    dir = parent;
  }
}

function exportedUiRoot(specifier: string, from: string): string | undefined {
  let resolved: string;
  try {
    resolved = createRequire(join(resolve(from), "package.json")).resolve(
      specifier,
    );
  } catch {
    return undefined;
  }
  return basename(resolved) === "index.html" ? dirname(resolved) : undefined;
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function sendUnavailable(
  res: ServerResponse,
  appName: string,
  problem?: string,
): void {
  if (res.headersSent) {
    return;
  }
  res.writeHead(503, { "content-type": "text/plain; charset=utf-8" });
  res.end(
    `The "${appName}" UI is not available.\n${problem ?? "See the stelis output for why."}\n`,
  );
}

async function listen(server: Server, port: number): Promise<number> {
  await new Promise<void>((done, fail) => {
    server.once("error", fail);
    server.listen(port, HOST, () => {
      server.removeListener("error", fail);
      done();
    });
  });
  return (server.address() as AddressInfo).port;
}

async function closeHttp(server: Server): Promise<void> {
  const closed = new Promise<void>((done, fail) => {
    server.close((err) => {
      if (
        err &&
        (err as NodeJS.ErrnoException).code !== "ERR_SERVER_NOT_RUNNING"
      ) {
        fail(err);
      } else {
        done();
      }
    });
  });
  server.closeAllConnections();
  await closed;
}
