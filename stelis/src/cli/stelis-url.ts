import { DEFAULT_PORT } from "../core/config/services/config.js";
import { loadConfig } from "../platforms/node/config.js";
import { trimTrailingSlash } from "../client/http.js";

/**
 * Where a script sends its requests: `STELIS_URL` first, which is injected into
 * every handler step, then the port the project's own config serves on,
 * then the default. The same order `stelis` itself resolves in, minus the flag.
 */
export async function resolveStelisUrl(cwd = process.cwd()): Promise<string> {
  if (process.env.STELIS_URL) {
    return trimTrailingSlash(process.env.STELIS_URL);
  }
  const port = await loadConfig(cwd).then(
    ({ config }) =>
      config.api.kind === "local" ? config.api.port : DEFAULT_PORT,
    () => DEFAULT_PORT,
  );
  return `http://localhost:${port}`;
}
