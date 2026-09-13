// Where the UIs a project declares are served from: one Vite dev server in
// middleware mode per entry, each on its own port. Entrypoints resolve the same
// way whether they are a directory in the project or a directory shipped inside
// an installed package. The dashboard is a `ui` entry like any other, and
// nothing here knows which one it is.
//
// Every failure is per entry. A UI whose root does not exist, whose Vite server
// will not start, or which throws while serving answers 503 on its own port; the
// API and the other UIs are unaffected.

import { existsSync, statSync } from "node:fs";
import { createServer as createHttpServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { createRequire } from "node:module";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { ViteDevServer } from "vite";

// One entry in `config.ui`: a port to serve on, and what to serve there.
export interface UiEntry {
  port: number;
  // A path relative to the project (`./ui/issues`), or a directory inside an
  // installed package (`stelisjs/dashboard`). Either way it must contain an
  // `index.html`.
  entrypoint: string;
}

// Loopback only, as the API is: a dev server transforms and serves whatever it
// can reach on disk.
const HOST = "127.0.0.1";

// The stelis package root, from `<root>/stelis/dist/ui-host/ui-host.js`. A
// package-shipped UI imports the React client from here, and its dependencies
// live in this package's own tree rather than the project's.
const STELIS_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

// The browser client every UI builds on, resolved to the copy shipped with the
// stelis that is running.
const REACT_CLIENT = new URL("../react/index.js", import.meta.url);

export interface UiHostOptions {
  uis: readonly UiEntry[];
  // The project root: where a relative entrypoint starts and where `node_modules`
  // is looked up from.
  projectRoot: string;
  // What a UI's `VITE_STELIS_URL` points at.
  stelisUrl: string;
  warn?(message: string): void;
}

// A UI that has a port to itself, whether or not anything is serving on it yet.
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

  // Binds a port per entry, in order, and returns what the summary prints.
  async start(): Promise<ServedUi[]> {
    if (this.#options.uis.length === 0) return [];

    for (const [index, entry] of this.#options.uis.entries()) {
      const ui = await this.#startUi(entry, index);
      if (ui) this.#running.push(ui);
    }
    return this.#running.map(({ appName, port }) => ({ appName, port }));
  }

  // Closes every port and the Vite server behind it. Safe to re-enter.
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

  async #startUi(entry: UiEntry, index: number): Promise<RunningUi | undefined> {
    const { appName, root, problem } = resolveUiEntrypoint(
      entry.entrypoint,
      this.#options.projectRoot,
    );
    if (problem) this.#warn(`UI "${appName}" is unavailable: ${problem}`);

    const server = createHttpServer((req, res) => {
      void creating.then((vite) => {
        if (!vite) {
          sendUnavailable(res, appName, problem);
          return;
        }
        try {
          vite.middlewares(req, res);
        } catch (err) {
          this.#warn(`UI "${appName}" failed to serve ${req.url}: ${reason(err)}`);
          sendUnavailable(res, appName);
        }
      });
    });

    // Not awaited: creating a Vite server crawls the app's dependencies, and a
    // failure to create one is this UI's problem alone. It is created after the
    // http server above because its HMR socket rides on it, read by the handler
    // only once a request arrives, which is after this line.
    const creating =
      root === undefined
        ? Promise.resolve(undefined)
        : this.#createViteServer(root, appName, index, server).catch((err) => {
            this.#warn(`UI "${appName}" failed to start: ${reason(err)}`);
            return undefined;
          });

    let port: number;
    try {
      port = await listen(server, entry.port);
      // An `error` after the port is bound has no listener left, and an unhandled
      // one on this server would take the whole process with it.
      server.on("error", (err) => this.#warn(`UI "${appName}" server error: ${reason(err)}`));
    } catch (err) {
      // Nothing is listening, so there is no 503 to serve either: the URL is
      // simply not there, and the summary says so by leaving it out.
      this.#warn(`UI "${appName}" could not bind port ${entry.port}: ${reason(err)}`);
      void creating.then((vite) => vite?.close());
      return undefined;
    }

    return {
      appName,
      port,
      close: async () => {
        // Vite first: its HMR socket is an upgraded connection on this server, and
        // `closeAllConnections` leaves those alone. Closing the port first would
        // wait for the browser to disconnect; Vite's own close terminates them.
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
  ): Promise<ViteDevServer> {
    // Imported here so a project with no UIs, or one whose UIs are all broken,
    // never pays for loading Vite.
    const { createServer } = await import("vite");
    return await createServer({
      root,
      // The project's own `vite.config.ts`, if it has one, belongs to whatever it
      // runs standalone; the config that matters here is this one.
      configFile: false,
      appType: "spa",
      // Dependency pre-bundling writes into the cache directory, and a
      // package-shipped root sits in `node_modules` where writing is not ours to
      // do. One directory per entry, since two apps' dependency graphs differ and
      // two entries may carry the same name.
      cacheDir: join(
        this.#options.projectRoot,
        "node_modules",
        ".vite",
        `stelis-ui-${index}-${appName}`,
      ),
      server: {
        middlewareMode: true,
        // Left to itself, a middleware-mode server puts its HMR socket on a fixed
        // port of its own, on every interface: the second UI then collides with
        // the first, and the socket is reachable from the network. Riding on this
        // entry's own server keeps it per-UI and on loopback.
        hmr: { server },
        // A UI's module graph reaches outside its own root: the React client and,
        // for a package-shipped UI, the dependencies in this package's tree.
        fs: { allow: [root, this.#options.projectRoot, STELIS_ROOT] },
      },
      resolve: {
        // `stelisjs/react` must be the client of the stelis that is serving,
        // whatever the project's `node_modules` layout would otherwise resolve:
        // a UI shipped inside the package has no project dependency on it at all.
        // Match complete specifiers: a prefix alias would turn the stylesheet
        // import into `index.js/chat.css`.
        alias: [
          { find: /^stelisjs\/react$/, replacement: fileURLToPath(REACT_CLIENT) },
          {
            find: /^stelisjs\/react\/chat\.css$/,
            replacement: fileURLToPath(new URL("./chat.css", REACT_CLIENT)),
          },
        ],
        // The app and the package may each reach a React of their own; two copies
        // in one graph break every hook.
        dedupe: ["react", "react-dom"],
      },
      define: {
        // The entry's name, so a UI shipped as a package can tag what it emits
        // with the name it was mounted under.
        "import.meta.env.VITE_STELIS_APP": JSON.stringify(appName),
        // The server this host belongs to. Defined per entry rather than written
        // into the process environment, so two hosts in one process do not point
        // their UIs at whichever of them started first. An explicit
        // `VITE_STELIS_URL` still wins, as it does for a standalone `vite`.
        "import.meta.env.VITE_STELIS_URL": JSON.stringify(
          process.env.VITE_STELIS_URL ?? this.#options.stelisUrl,
        ),
      },
      // These servers share a terminal with the stelis summary and its warnings.
      logLevel: "warn",
    });
  }
}

interface RunningUi extends ServedUi {
  close(): Promise<void>;
}

export interface ResolvedUiEntrypoint {
  // What the entry is called: its directory name. The summary prints it, and a
  // UI tags its emits with it.
  appName: string;
  // The Vite root. Absent when the entrypoint could not be resolved, in which
  // case `problem` says why.
  root?: string;
  problem?: string;
}

/**
 * Turns a `config.ui` entrypoint into a Vite root. Relative and absolute paths
 * are taken against the project; anything else is a package specifier looked up
 * through `node_modules`, which is how a UI that ships inside a package (the
 * dashboard) is found.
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

// The last segment of the entrypoint: `./ui/issues` and `stelisjs/dashboard`
// name themselves `issues` and `dashboard`.
function appNameOf(entrypoint: string): string {
  const segments = entrypoint.split(/[/\\]/).filter((segment) => segment !== "" && segment !== ".");
  return segments[segments.length - 1] ?? "ui";
}

// A Vite root is a directory, which an `exports` map cannot name, so a package
// names one by exporting the `index.html` inside it, and a package with no map for
// the subpath is found by the `node_modules` walk Node's own resolution does,
// stopping at the directory rather than at a file.
function resolvePackageDir(specifier: string, from: string): string | undefined {
  const exported = exportedUiRoot(specifier, from);
  if (exported !== undefined) return exported;

  let dir = resolve(from);
  while (true) {
    const candidate = join(dir, "node_modules", specifier);
    if (isDirectory(candidate)) return candidate;
    const parent = dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
}

function exportedUiRoot(specifier: string, from: string): string | undefined {
  let resolved: string;
  try {
    resolved = createRequire(join(resolve(from), "package.json")).resolve(specifier);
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

// What a UI's port answers while there is nothing serving on it. Plain text: the
// browser is showing it to a developer, and the reason is already in the terminal.
function sendUnavailable(res: ServerResponse, appName: string, problem?: string): void {
  if (res.headersSent) return;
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
      if (err && (err as NodeJS.ErrnoException).code !== "ERR_SERVER_NOT_RUNNING") fail(err);
      else done();
    });
  });
  // A dev server holds websockets and long-lived module requests open; closing
  // the port has to take them with it or shutdown waits for the browser.
  server.closeAllConnections();
  await closed;
}

function reason(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
