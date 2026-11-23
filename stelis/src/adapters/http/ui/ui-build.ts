import { join } from "node:path";
import { ConfigError } from "../../../core/config/errors/config-errors.js";
import type { UiEntry } from "../../../core/config/services/config.js";
import { importAtRuntime } from "../../../shared/import-at-runtime.js";
import {
  resolveUiEntrypoint,
  servedSettings,
  uiViteConfig,
} from "./ui-host.js";

export interface UiBuildOptions {
  uis: readonly UiEntry[];
  projectRoot: string;
  outDir: string;
  url?: string;
}

export interface BuiltUi {
  appName: string;
  outDir: string;
}

export async function buildUis(options: UiBuildOptions): Promise<BuiltUi[]> {
  const buildable: { entry: UiEntry; appName: string; root: string }[] = [];
  const problems: string[] = [];
  for (const entry of options.uis) {
    const { appName, root, problem } = resolveUiEntrypoint(
      entry.entrypoint,
      options.projectRoot,
    );
    if (root === undefined) {
      problems.push(`UI "${appName}" cannot be built: ${problem}`);
    } else if (buildable.some((other) => other.appName === appName)) {
      problems.push(
        `Two UIs are named "${appName}" and would build into the same directory.`,
      );
    } else {
      buildable.push({ entry, appName, root });
    }
  }
  if (problems.length > 0) {
    throw new ConfigError(problems.join("\n"));
  }

  const { build } = await importAtRuntime<typeof import("vite")>("vite");
  const built: BuiltUi[] = [];
  for (const { entry, appName, root } of buildable) {
    const outDir = join(options.outDir, appName);
    await build({
      ...uiViteConfig(root, appName, servedSettings(entry, options.url)),
      base: "./",
      build: {
        outDir,
        emptyOutDir: true,
        rolldownOptions: {
          onwarn(warning, warn) {
            if (warning.code !== "MODULE_LEVEL_DIRECTIVE") {
              warn(warning);
            }
          },
        },
      },
    });
    built.push({ appName, outDir });
  }
  return built;
}
