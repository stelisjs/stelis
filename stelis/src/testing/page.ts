import { mkdir, rm } from "node:fs/promises";
import { basename, extname, join, resolve } from "node:path";
import type { Browser, Page } from "playwright-core";
import { resolveUiEntrypoint, UiHost } from "../adapters/http/ui/ui-host.js";
import type { StelisConfig } from "../core/config/services/config.js";
import { PAGE_BRIDGE, type PageBridge } from "../shared/page-bridge.js";
import {
  app,
  configure,
  drive,
  reset,
  start,
  type Driver,
  type TestHooks,
} from "./harness.js";

export interface PageHooks extends TestHooks {
  beforeEach(
    hook: (context: { task: { file: { filepath: string } } }) => Promise<void>,
  ): void;
  beforeAll(hook: () => Promise<void>): void;
  afterAll(hook: () => Promise<void>): void;
}

export interface PageOptions {
  /** The UI to open, as a `config.ui` entrypoint; the first one in the config by default. */
  ui?: string;
  /** The directory the entrypoint is relative to; the working directory by default. */
  root?: string;
}

const READY_TIMEOUT_MS = 15_000;

let browser: Browser | undefined;
let current: Page | undefined;
let closing: (() => Promise<void>)[] = [];
let recordings: string | undefined;

/**
 * Runs each test against a fresh app served over HTTP, with its UI open in a
 * Chromium page. `dispatch` and `play` then go through the page's store, so a
 * test triggers what a click would and reads what the page and the log hold:
 *
 * ```ts
 * // tests/e2e/setup.ts, listed in the e2e project's `setupFiles`
 * setupPage(config, { beforeAll, afterAll, beforeEach, afterEach });
 *
 * // tests/e2e/todos.test.ts
 * const { todoId } = await dispatch(AddTodo, { text: "Buy milk" });
 * await dispatch(StartEditing, { todoId });
 * await expectUiState<State>({ editing: todoId });
 * expectProjection(todoList, [{ todoId, text: "Buy milk" }]);
 * ```
 *
 * With `STELIS_RECORD` set, `play` takes a screenshot after each `when` command,
 * `01-CompleteTodo.png` and on, into `.stelis/recordings/<test file name>/`
 * under `root`, which each test empties first.
 *
 * The browser is Playwright's Chromium when `playwright-core install chromium`
 * has run, and the Chrome on this machine otherwise.
 */
export function setupPage(
  config: StelisConfig,
  hooks: PageHooks,
  options: PageOptions = {},
): void {
  configure(config);
  hooks.beforeAll(async () => {
    browser = await launch();
  });
  hooks.afterAll(async () => {
    await browser?.close();
    browser = undefined;
  });
  hooks.beforeEach(async ({ task }) => {
    await start();
    if (process.env.STELIS_RECORD) {
      const { filepath } = task.file;
      recordings = join(
        rootOf(options),
        ".stelis/recordings",
        basename(filepath, extname(filepath)),
      );
      await rm(recordings, { recursive: true, force: true });
      await mkdir(recordings, { recursive: true });
    }
    await open(config, options);
  });
  hooks.afterEach(async () => {
    await close();
    await reset();
  });
}

/** The page the current test drives, for what the functions here do not cover. */
export function page(): Page {
  if (current === undefined) {
    throw new Error("No page is open: is setupPage() in a setup file?");
  }
  return current;
}

async function storeState(): Promise<unknown> {
  return await page().evaluate((key) => {
    const store = (
      globalThis as unknown as Record<string, PageBridge | undefined>
    )[key]?.stores.find((candidate) => !candidate.system);
    if (store === undefined) {
      throw new Error("The page has no store.");
    }
    return store.state();
  }, PAGE_BRIDGE);
}

function rootOf(options: PageOptions): string {
  return resolve(options.root ?? process.cwd());
}

async function open(config: StelisConfig, options: PageOptions): Promise<void> {
  const root = rootOf(options);
  const entrypoint = options.ui ?? config.ui?.[0]?.entrypoint;
  if (entrypoint === undefined) {
    throw new Error(
      "setupPage() needs a UI: pass { ui } or list one under `ui` in the config.",
    );
  }
  const { problem } = resolveUiEntrypoint(entrypoint, root);
  if (problem !== undefined) {
    throw new Error(problem);
  }

  const served = await app().serve();
  const snapshots = config.ui?.find(
    (entry) => entry.entrypoint === entrypoint,
  )?.snapshots;
  const host = new UiHost({
    uis: [{ entrypoint, port: 0, snapshots }],
    projectRoot: root,
    stelisUrl: served.url,
    warn: console.warn,
  });
  closing.push(() => host.stop());
  const [ui] = await host.start();
  if (ui === undefined) {
    throw new Error(`The "${entrypoint}" UI did not start.`);
  }

  if (browser === undefined) {
    throw new Error("No browser is running: is setupPage() in a setup file?");
  }
  const opened = await browser.newPage();
  closing.push(() => opened.close());
  const errors: Error[] = [];
  opened.on("pageerror", (error) => errors.push(error));
  const check = () => {
    if (errors.length > 0) {
      throw errors[0];
    }
  };
  current = opened;
  const driver: Driver = {
    async dispatch(name, payload) {
      check();
      return await opened.evaluate(
        ([key, type, input]) => {
          const stores =
            (globalThis as unknown as Record<string, PageBridge | undefined>)[
              key
            ]?.stores ?? [];
          const store = stores.find((candidate) =>
            candidate.commands.includes(type),
          );
          if (store === undefined) {
            throw new Error(`No store on the page has a command "${type}".`);
          }
          return store.dispatch(type, input);
        },
        [PAGE_BRIDGE, name, payload] as const,
      );
    },
    async settled() {
      check();
      const target =
        app().log.findLast((entry) => entry.kind === "event")?.position ?? 0;
      await opened.waitForFunction(
        ([key, position]) => {
          const stores =
            (globalThis as unknown as Record<string, PageBridge | undefined>)[
              key
            ]?.stores ?? [];
          return (
            stores.length > 0 &&
            stores.every((store) => store.position() >= position)
          );
        },
        [PAGE_BRIDGE, target] as const,
        { timeout: READY_TIMEOUT_MS },
      );
      check();
    },
    async played(command, index) {
      if (recordings === undefined) {
        return;
      }
      const name = `${String(index + 1).padStart(2, "0")}-${command.type}.png`;
      await opened.evaluate("new Promise(requestAnimationFrame)");
      await opened.screenshot({
        path: join(recordings, name),
        animations: "disabled",
      });
    },
    uiState: storeState,
  };
  drive(driver);
  await opened.goto(`http://127.0.0.1:${ui.port}/`);
  await driver.settled();
}

async function close(): Promise<void> {
  current = undefined;
  recordings = undefined;
  while (closing.length > 0) {
    await closing.pop()!();
  }
}

async function launch(): Promise<Browser> {
  const { chromium } = await import("playwright-core");
  let failure: unknown;
  for (const options of [{}, { channel: "chrome" }]) {
    try {
      return await chromium.launch(options);
    } catch (error) {
      failure ??= error;
    }
  }
  throw failure;
}
