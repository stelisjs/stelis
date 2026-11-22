import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, test, vi } from "vite-plus/test";
import { DEFAULT_PORT } from "../../core/config/services/config.js";
import { resolveStelisUrl } from "../stelis-url.js";

const fixtures = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../../test/fixtures",
);
const fixture = (name: string) => resolve(fixtures, name);

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("resolveStelisUrl", () => {
  test("prefers STELIS_URL, without a trailing slash", async () => {
    vi.stubEnv("STELIS_URL", "http://env:9999/");

    expect(await resolveStelisUrl(fixture("valid"))).toBe("http://env:9999");
  });

  test("falls back to the port the project's config serves on", async () => {
    vi.stubEnv("STELIS_URL", "");

    expect(await resolveStelisUrl(fixture("valid"))).toBe(
      "http://localhost:4321",
    );
  });

  test("falls back to the default port outside a project", async () => {
    vi.stubEnv("STELIS_URL", "");

    expect(await resolveStelisUrl(fixture("no-such-project"))).toBe(
      `http://localhost:${DEFAULT_PORT}`,
    );
  });
});
