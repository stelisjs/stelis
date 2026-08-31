import { mkdtemp, mkdir, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, test } from "vitest";
import { assertSingleStelisCopy, ConfigError } from "../config.js";

// This checkout, which is the copy the test run itself is using.
const stelisRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");

let project: string;

beforeEach(async () => {
  project = await mkdtemp(join(tmpdir(), "stelis-copy-"));
});

async function installCopy(target: string): Promise<void> {
  await mkdir(target, { recursive: true });
  await writeFile(join(target, "package.json"), JSON.stringify({ name: "event-stelis" }));
}

describe("assertSingleStelisCopy", () => {
  test("passes when the project has no copy of its own", () => {
    expect(() => assertSingleStelisCopy(project)).not.toThrow();
  });

  test("passes when the project's copy is the running one", async () => {
    await mkdir(join(project, "node_modules"), { recursive: true });
    await symlink(stelisRoot, join(project, "node_modules", "event-stelis"));

    expect(() => assertSingleStelisCopy(project)).not.toThrow();
  });

  test("names both copies when they differ", async () => {
    await installCopy(join(project, "node_modules", "event-stelis"));

    expect(() => assertSingleStelisCopy(project)).toThrow(ConfigError);
    expect(() => assertSingleStelisCopy(project)).toThrow(stelisRoot);
  });

  test("finds a copy hoisted above the project directory", async () => {
    await installCopy(join(project, "node_modules", "event-stelis"));
    const nested = join(project, "packages", "app");
    await mkdir(nested, { recursive: true });

    expect(() => assertSingleStelisCopy(nested)).toThrow(ConfigError);
  });
});
