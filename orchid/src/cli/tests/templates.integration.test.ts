import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { templates } from "../create.js";

// A template's TypeScript is run by Node itself, never compiled, so nothing else
// would catch a type error in it before a user hit it in a scaffolded project.
// Each is checked with its own tsconfig — the one it ships — against this repo's
// build, which the template reaches through `node_modules/event-orchid`.

const repoRoot = fileURLToPath(new URL("../../../..", import.meta.url));
const tsc = fileURLToPath(new URL("../../../../node_modules/typescript/bin/tsc", import.meta.url));

async function typecheck(template: string): Promise<{ code: number | null; output: string }> {
  const child = spawn(process.execPath, [tsc, "-p", `templates/${template}`], { cwd: repoRoot });
  let output = "";
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => (output += chunk));
  child.stderr.on("data", (chunk: string) => (output += chunk));
  const code = await new Promise<number | null>((resolve) => child.on("exit", resolve));
  return { code, output };
}

describe("the bundled templates", async () => {
  for (const template of await templates()) {
    test(`\`${template}\` typechecks with its own tsconfig`, async () => {
      const { code, output } = await typecheck(template);
      expect(output).toBe("");
      expect(code).toBe(0);
    });
  }
});
