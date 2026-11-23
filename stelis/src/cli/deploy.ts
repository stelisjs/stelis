import { ConfigError } from "../core/config/errors/config-errors.js";
import {
  ApiClientError,
  deploy as deployManifest,
} from "../platforms/node/deploy.js";
import { CliError, httpUrl } from "./shared.js";

export interface DeployOptions {
  url?: string;
}

export async function deploy(
  group: string,
  options: DeployOptions,
  cwd = process.cwd(),
): Promise<void> {
  const url = workerUrl(options.url);
  let deployed;
  try {
    deployed = await deployManifest(cwd, group, url);
  } catch (err) {
    if (err instanceof ConfigError || err instanceof ApiClientError) {
      throw new CliError(err.message);
    }
    throw err;
  }
  const { manifest, central } = deployed;
  const inGroup = (entries: Record<string, { group?: string }>) =>
    Object.entries(entries)
      .filter(([, entry]) => entry.group === group)
      .map(([name]) => name);
  console.log(`manifest         ${central}`);
  console.log(`${group.padEnd(16)} ${url}`);
  for (const [label, names] of [
    ["commands", inGroup(manifest.commands)],
    ["queries", inGroup(manifest.queries)],
    ["process managers", inGroup(manifest.processManagers)],
  ] as const) {
    if (names.length > 0) {
      console.log(`${label.padEnd(16)} ${names.join(", ")}`);
    }
  }
}

function workerUrl(url: string | undefined): string {
  if (url === undefined) {
    throw new CliError(
      "`stelis deploy` needs --url, the URL the group's Worker answers on.",
    );
  }
  return httpUrl(url);
}
