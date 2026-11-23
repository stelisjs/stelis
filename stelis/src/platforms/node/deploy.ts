import { ApiClient } from "../../adapters/api-client/client.js";
import { loadConfig } from "../../adapters/fs/load-config.js";
import { centralAppUrl } from "../../core/config/definitions/api.js";
import { ConfigError } from "../../core/config/errors/config-errors.js";
import {
  buildManifest,
  type Manifest,
} from "../../core/config/services/manifest.js";
import { withStelisEntries } from "../../main/registries.js";

export { ApiClientError } from "../../adapters/api-client/client.js";
export type { Manifest } from "../../core/config/services/manifest.js";

export interface Deployed {
  manifest: Manifest;
  central: string;
}

export async function deploy(
  cwd: string,
  group: string,
  url: string,
): Promise<Deployed> {
  const loaded = await loadConfig(cwd);
  const { config } = loaded;
  const { api } = config;
  if (api.kind !== "central") {
    throw new ConfigError(
      "`stelis deploy` uploads a manifest to the central API, so it needs `api: central(...)` in the config.",
    );
  }
  const manifest = buildManifest(
    { ...withStelisEntries(loaded), config: { ...config, api } },
    group,
    url,
  );
  const token = process.env.STELIS_APP_TOKEN;
  if (!token) {
    throw new ConfigError(
      "`stelis deploy` sends the app token from STELIS_APP_TOKEN, which is not set.",
    );
  }
  const central = centralAppUrl(api);
  await new ApiClient({ url: central, token }).request("PUT", "/manifest", {
    body: manifest,
  });
  return { manifest, central };
}
