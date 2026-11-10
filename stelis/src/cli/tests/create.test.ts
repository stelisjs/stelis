import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { create, DEFAULT_TEMPLATE, templates } from "../create.js";
import { stelisVersion } from "../shared.js";

let cwd: string;

beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), "stelis-create-"));
  vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(async () => {
  vi.restoreAllMocks();
  await rm(cwd, { recursive: true, force: true });
});

const LAYOUT = [
  "config.ts",
  "docker-compose.yml",
  "tsconfig.json",
  "package.json",
  "README.md",
  ".gitignore",
  ".mcp.json",
  "pnpm-workspace.yaml",
  "events/events.ts",
  "commands/commands.ts",
  "handlers/recipes.ts",
  "bots/claude-template.ts",
  join("ui", "cookbook", "index.html"),
];

async function read(project: string, file: string): Promise<string> {
  return await readFile(join(cwd, project, file), "utf8");
}

describe("stelis create", () => {
  test("scaffolds the documented layout from the default template", async () => {
    await create("demo", {}, cwd);

    for (const file of LAYOUT) {
      await expect(read("demo", file)).resolves.toBeTypeOf("string");
    }
  });

  test("names the project and pins the library to this CLI's version", async () => {
    await create("demo", {}, cwd);

    const pkg = JSON.parse(await read("demo", "package.json")) as {
      name: string;
      dependencies: Record<string, string>;
    };
    expect(pkg.name).toBe("demo");
    expect(pkg.dependencies["stelisjs"]).toBe(stelisVersion);
    expect(await read("demo", "README.md")).toContain("# demo");
  });

  test("configures Claude to reach the stelis MCP endpoint", async () => {
    await create("demo", {}, cwd);

    const mcp = JSON.parse(await read("demo", ".mcp.json")) as {
      mcpServers: Record<string, { type: string; url: string }>;
    };
    expect(mcp.mcpServers.stelis).toEqual({
      type: "http",
      url: "${STELIS_URL:-http://localhost:1234}/mcp",
      headers: {
        "X-Stelis-Run-Id": "${STELIS_RUN_ID:-}",
        "X-Stelis-Chat-Id": "${STELIS_CHAT_ID:-}",
      },
    });
  });

  test("leaves the repo's own link to the library behind", async () => {
    await create("demo", {}, cwd);

    await expect(read("demo", join("node_modules", "stelisjs", "package.json"))).rejects.toThrow();
  });

  test("prints the next steps", async () => {
    const log = vi.spyOn(console, "log");
    await create("demo", {}, cwd);

    const printed = log.mock.calls.flat().join("\n");
    expect(printed).toContain("cd demo");
    expect(printed).toContain("pnpm install");
    expect(printed).toContain("docker compose up -d");
    expect(printed).toContain("pnpm stelis start");
  });

  test("creates into an empty directory that already exists", async () => {
    await mkdir(join(cwd, "demo"));

    await create("demo", {}, cwd);

    await expect(read("demo", "config.ts")).resolves.toContain("StelisConfig");
  });

  test("refuses a directory with anything in it", async () => {
    await mkdir(join(cwd, "demo"));
    await writeFile(join(cwd, "demo", "notes.txt"), "mine");

    await expect(create("demo", {}, cwd)).rejects.toThrow(/already exists and is not empty/);
    await expect(read("demo", "notes.txt")).resolves.toBe("mine");
  });

  test("explains a target that is a file rather than dumping the copy's error", async () => {
    await writeFile(join(cwd, "demo"), "not a directory");

    await expect(create("demo", {}, cwd)).rejects.toThrow(/Cannot create/);
  });

  test.each(["../src", "..", "."])(
    "takes a template name, not a path out of the package: %j",
    async (template) => {
      await expect(create("demo", { template }, cwd)).rejects.toThrow(`no "${template}" template`);
      expect(await readdir(cwd)).toEqual([]);
    },
  );

  test("names the templates it has when asked for one it does not", async () => {
    await expect(create("demo", { template: "nope" }, cwd)).rejects.toThrow(
      new RegExp(`no "nope" template.*${DEFAULT_TEMPLATE}`),
    );
  });

  test("scaffolds the cookbook with an initial recipe assistant and the book UI", async () => {
    await create("my-cookbook", { template: "cookbook" }, cwd);
    expect(await templates()).toContain("cookbook");
    const pkg = JSON.parse(await read("my-cookbook", "package.json"));
    expect(pkg.name).toBe("my-cookbook");
    expect(pkg.dependencies.stelisjs).toBe(stelisVersion);
    for (const file of [
      "config.ts",
      "events/events.ts",
      "events/schema.ts",
      "events/projection.ts",
      "commands/commands.ts",
      "handlers/tools.ts",
      "handlers/recipes.ts",
      "handlers/ingredients.ts",
      "handlers/status.ts",
      "seedData.ts",
      "secrets.ts",
      "bots/claude-template.ts",
      "ui/cookbook/App.tsx",
      "ui/cookbook/index.html",
      "ui/cookbook/i18n.ts",
      "tests/cookbook.test.ts",
      ".mcp.json",
      ".gitignore",
    ]) {
      await expect(read("my-cookbook", file)).resolves.toBeTypeOf("string");
    }
    expect(await read("my-cookbook", "config.ts")).toContain(
      "dynamicBotTemplates: [claudeTemplate]",
    );
    expect(await read("my-cookbook", "config.ts")).toContain("  seedData,");
    expect(await read("my-cookbook", "seedData.ts")).toContain("DynamicBotCreated.create({");
    expect(await read("my-cookbook", "README.md")).toContain("# my-cookbook");
    await expect(read("my-cookbook", "workflows/recipeAgent.ts")).rejects.toThrow();
    await expect(read("my-cookbook", "workflows/ingredientAgent.ts")).rejects.toThrow();
    await expect(read("my-cookbook", "ui/desk/App.tsx")).rejects.toThrow();
    await expect(read("my-cookbook", "node_modules/stelisjs/package.json")).rejects.toThrow();
  });

  test("scaffolds the reviewer with its git script, both bots and the review UI", async () => {
    await create("my-reviewer", { template: "reviewer" }, cwd);
    expect(await templates()).toContain("reviewer");
    const pkg = JSON.parse(await read("my-reviewer", "package.json"));
    expect(pkg.name).toBe("my-reviewer");
    expect(pkg.dependencies.stelisjs).toBe(stelisVersion);
    for (const file of [
      "ui/reviewer/index.html",
      "scripts/review-git.ts",
      "bots/agent.ts",
      "bots/debugger.ts",
      ".gitignore",
    ]) {
      await expect(read("my-reviewer", file)).resolves.toBeTypeOf("string");
    }
    expect(await read("my-reviewer", "README.md")).toContain("# my-reviewer");
    await expect(readdir(join(cwd, "my-reviewer", ".stelis"))).rejects.toThrow();
    await expect(read("my-reviewer", "node_modules/stelisjs/package.json")).rejects.toThrow();
  });

  test("scaffolds the tile workshop with its showroom and studio UIs", async () => {
    await create("my-workshop", { template: "tiles" }, cwd);
    expect(await templates()).toContain("tiles");
    const pkg = JSON.parse(await read("my-workshop", "package.json"));
    expect(pkg.name).toBe("my-workshop");
    expect(pkg.dependencies.stelisjs).toBe(stelisVersion);
    for (const file of [
      "seedData.ts",
      "events/events.ts",
      "ui/showroom/index.html",
      "ui/studio/index.html",
      "bots/assistant.ts",
      "bots/visualiser.ts",
      ".mcp.json",
      ".claude/bot-hooks.json",
      ".gitignore",
    ]) {
      await expect(read("my-workshop", file)).resolves.toBeTypeOf("string");
    }
    expect(await read("my-workshop", "README.md")).toContain("# my-workshop");
    await expect(read("my-workshop", "node_modules/stelisjs/package.json")).rejects.toThrow();
  });

  test("ships the default template", async () => {
    expect(await templates()).toContain(DEFAULT_TEMPLATE);
  });
});
