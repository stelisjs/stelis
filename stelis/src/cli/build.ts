import { relative } from "node:path";
import { ConfigError } from "../core/config/errors/config-errors.js";
import { build as buildUis } from "../platforms/node/build.js";
import { CliError, httpUrl } from "./shared.js";

export interface BuildOptions {
  url?: string;
}

export async function build(
  options: BuildOptions,
  cwd = process.cwd(),
): Promise<void> {
  const url = options.url === undefined ? undefined : httpUrl(options.url);
  let built;
  try {
    built = await buildUis(cwd, url);
  } catch (err) {
    if (err instanceof ConfigError) {
      throw new CliError(err.message);
    }
    throw err;
  }
  for (const { appName, outDir } of built) {
    console.log(`${appName.padEnd(16)} ${relative(cwd, outDir)}`);
  }
}
