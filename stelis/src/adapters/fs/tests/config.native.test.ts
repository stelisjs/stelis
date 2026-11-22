import { execFileSync, execSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { beforeAll, describe, expect, test } from "vite-plus/test";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
const fixtures = resolve(root, "test/fixtures");

describe("loadConfig under native Node", () => {
  beforeAll(() => {
    if (!existsSync(resolve(root, "dist/index.js"))) {
      execSync("pnpm build", { cwd: root, stdio: "inherit" });
    }
  });

  test("loads a fixture project's config.ts via the built package under plain `node`", () => {
    const output = execFileSync(
      process.execPath,
      [resolve(fixtures, "native-runner.mjs"), resolve(fixtures, "valid")],
      { cwd: root, encoding: "utf8" },
    );

    expect(JSON.parse(output)).toEqual({
      db: "postgres://stelis:stelis@localhost:5432/stelis",
      events: ["OrderPlaced", "OrderShipped"],
    });
  });

  test("loads dynamic bot templates under native Node", () => {
    const output = execFileSync(
      process.execPath,
      [
        resolve(fixtures, "native-runner.mjs"),
        resolve(fixtures, "dynamic-bot-valid"),
      ],
      { cwd: root, encoding: "utf8" },
    );
    expect(JSON.parse(output)).toMatchObject({
      db: "postgres://localhost/stelis",
      events: [],
    });
  });

  test("loads a packaged plugin from config.ts under native Node", () => {
    const output = execFileSync(
      process.execPath,
      [
        resolve(fixtures, "native-runner.mjs"),
        resolve(fixtures, "plugin-project"),
      ],
      { cwd: root, encoding: "utf8" },
    );
    expect(JSON.parse(output)).toEqual({
      db: "postgres://localhost/stelis",
      events: [
        "MessageReceived",
        "discord.MessageImportFailed",
        "discord.MessageReceived",
        "discord.MessageSent",
        "discord.MissedMessagesReceived",
        "discord.SettingsChanged",
      ],
    });
  });

  test.each(["dynamic-bot-valid", "multiple-triggers"])(
    "typechecks the %s project config",
    (fixture) => {
      execFileSync(
        process.execPath,
        [
          createRequire(import.meta.url).resolve("typescript/bin/tsc"),
          "--noEmit",
          "--strict",
          "--skipLibCheck",
          "--target",
          "es2023",
          "--module",
          "nodenext",
          "--types",
          "node",
          resolve(fixtures, fixture, "config.ts"),
        ],
        { cwd: root, encoding: "utf8" },
      );
    },
  );

  test("a missing export in the import graph is reported instead of blamed on type stripping", () => {
    const stderr = loadFailureStderr(resolve(fixtures, "missing-export"));

    expect(stderr).toContain("does not provide an export named 'defineFeeder'");
    expect(stderr).toContain("helper.ts");
    expect(stderr).not.toContain("type stripping");
  });
});

function loadFailureStderr(dir: string): string {
  try {
    execFileSync(
      process.execPath,
      [resolve(fixtures, "native-runner.mjs"), dir],
      {
        cwd: root,
        encoding: "utf8",
        stdio: ["ignore", "ignore", "pipe"],
      },
    );
  } catch (error) {
    return (error as { stderr?: string }).stderr ?? "";
  }
  throw new Error(`Expected loading the config in "${dir}" to fail.`);
}
