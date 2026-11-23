import { join } from "node:path";
import { buildUis, type BuiltUi } from "../../adapters/http/ui/ui-build.js";
import { loadConfig } from "../../adapters/fs/load-config.js";
import { ConfigError } from "../../core/config/errors/config-errors.js";

export type { BuiltUi } from "../../adapters/http/ui/ui-build.js";

export async function build(cwd: string, url?: string): Promise<BuiltUi[]> {
  const { config } = await loadConfig(cwd);
  if (config.ui.length === 0) {
    throw new ConfigError(
      "`stelis build` builds the UIs in `config.ui`, and it lists none.",
    );
  }
  return await buildUis({
    uis: config.ui,
    projectRoot: cwd,
    outDir: join(cwd, "dist", "ui"),
    ...(url !== undefined && { url }),
  });
}
