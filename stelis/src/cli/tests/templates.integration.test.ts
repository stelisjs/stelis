import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vite-plus/test";
import { templates } from "../create.js";

const repoRoot = fileURLToPath(new URL("../../../..", import.meta.url));
const tsc = fileURLToPath(
  new URL("../../../../node_modules/typescript/bin/tsc", import.meta.url),
);

async function typecheck(
  template: string,
): Promise<{ code: number | null; output: string }> {
  const child = spawn(process.execPath, [tsc, "-p", `templates/${template}`], {
    cwd: repoRoot,
  });
  let output = "";
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => (output += chunk));
  child.stderr.on("data", (chunk: string) => (output += chunk));
  const code = await new Promise<number | null>((resolve) =>
    child.on("exit", resolve),
  );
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
