import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { afterEach, describe, expect, test, vi } from "vite-plus/test";
import { DEFAULT_PORT } from "../../core/config/services/config.js";
import { resolveBaseUrl } from "../shared.js";

const fixtures = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../../test/fixtures",
);
const fixture = (name: string) => resolve(fixtures, name);

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("resolveBaseUrl", () => {
  test("prefers the flag over everything else", async () => {
    vi.stubEnv("STELIS_URL", "http://env:9999");

    expect(await resolveBaseUrl("http://flag:1111", fixture("valid"))).toBe(
      "http://flag:1111",
    );
  });

  test("falls back to STELIS_URL, without a trailing slash", async () => {
    vi.stubEnv("STELIS_URL", "http://env:9999/");

    expect(await resolveBaseUrl(undefined, fixture("valid"))).toBe(
      "http://env:9999",
    );
  });

  test("falls back to the port the project's config serves on", async () => {
    vi.stubEnv("STELIS_URL", "");

    expect(await resolveBaseUrl(undefined, fixture("valid"))).toBe(
      "http://localhost:4321",
    );
  });

  test("falls back to the default port outside a project", async () => {
    vi.stubEnv("STELIS_URL", "");

    expect(await resolveBaseUrl(undefined, fixture("no-such-project"))).toBe(
      `http://localhost:${DEFAULT_PORT}`,
    );
  });
});
