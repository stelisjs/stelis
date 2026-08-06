import { mkdtemp, mkdir, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, test } from "vitest";
import { assertSingleOrchidCopy, ConfigError } from "../config.js";

// This checkout, which is the copy the test run itself is using.
const orchidRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");

let project: string;

beforeEach(async () => {
  project = await mkdtemp(join(tmpdir(), "orchid-copy-"));
});

async function installCopy(target: string): Promise<void> {
  await mkdir(target, { recursive: true });
  await writeFile(join(target, "package.json"), JSON.stringify({ name: "event-orchid" }));
}

describe("assertSingleOrchidCopy", () => {
  test("passes when the project has no copy of its own", () => {
    expect(() => assertSingleOrchidCopy(project)).not.toThrow();
  });

  test("passes when the project's copy is the running one", async () => {
    await mkdir(join(project, "node_modules"), { recursive: true });
    await symlink(orchidRoot, join(project, "node_modules", "event-orchid"));

    expect(() => assertSingleOrchidCopy(project)).not.toThrow();
  });

  test("names both copies when they differ", async () => {
    await installCopy(join(project, "node_modules", "event-orchid"));

    expect(() => assertSingleOrchidCopy(project)).toThrow(ConfigError);
    expect(() => assertSingleOrchidCopy(project)).toThrow(orchidRoot);
  });

  test("finds a copy hoisted above the project directory", async () => {
    await installCopy(join(project, "node_modules", "event-orchid"));
    const nested = join(project, "packages", "app");
    await mkdir(nested, { recursive: true });

    expect(() => assertSingleOrchidCopy(nested)).toThrow(ConfigError);
  });
});
