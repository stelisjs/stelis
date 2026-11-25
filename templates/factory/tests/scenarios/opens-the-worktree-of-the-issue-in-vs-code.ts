import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ExecuteCliCommand, projection, sh } from "stelisjs";
import type { Scenario } from "stelisjs/testing";
import { OpenInVsCode } from "../../commands/commands.ts";
import { started } from "../given.ts";
import { passing } from "../steps.ts";

const worktree = mkdtempSync(join(realpathSync(tmpdir()), "factory-worktree-"));

const commandLines = projection([ExecuteCliCommand], {
  initial: (): string[] => [],
  reduce: (lines, entry) =>
    ExecuteCliCommand.is(entry) ? [...lines, entry.payload.command] : lines,
});

export const steps = passing();

export default {
  description: "opens the worktree of the issue, and of no other, in VS Code",
  given: [...started(1), ...started(2, "implement-simplify", worktree)],
  when: [OpenInVsCode.create({ issueNum: 2 })],
  expectProjection: [commandLines, [sh`code ${worktree}`]],
} satisfies Scenario;
