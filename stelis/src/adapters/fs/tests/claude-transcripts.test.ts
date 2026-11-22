import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vite-plus/test";
import {
  claudeConfigDir,
  ClaudeTranscripts,
  transcriptTitle,
} from "../claude-transcripts.js";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "claude-transcripts-"));
});
afterEach(async () => await rm(dir, { recursive: true, force: true }));

const lines = (...entries: unknown[]) =>
  entries.map((entry) => JSON.stringify(entry)).join("\n");

test("a transcript's title is its last renamed title, or else the last one Claude generated", () => {
  const generated = lines(
    { type: "user", message: { content: 'type "ai-title"' } },
    { type: "ai-title", aiTitle: "Issue 56", sessionId: "s1" },
    {
      type: "ai-title",
      aiTitle: "Name runs from session titles",
      sessionId: "s1",
    },
  );
  expect(transcriptTitle(generated)).toBe("Name runs from session titles");
  expect(
    transcriptTitle(
      `${lines(
        { type: "custom-title", customTitle: "Titles", sessionId: "s1" },
        { type: "ai-title", aiTitle: "Later", sessionId: "s1" },
      )}\n{"type":"ai-title", broken`,
    ),
  ).toBe("Titles");
  expect(transcriptTitle(lines({ type: "user" }))).toBeUndefined();
});

test("titles are read from the session's transcript in any project", async () => {
  const project = join(dir, "projects", "-Users-me-work");
  await mkdir(project, { recursive: true });
  await mkdir(join(dir, "projects", "-Users-me-other"));
  const transcripts = new ClaudeTranscripts(dir);
  expect(await transcripts.title("s1")).toBeUndefined();

  await writeFile(
    join(project, "s1.jsonl"),
    lines({ type: "ai-title", aiTitle: "First" }),
  );
  expect(await transcripts.title("s1")).toBe("First");
  await writeFile(
    join(project, "s1.jsonl"),
    lines({ type: "ai-title", aiTitle: "Second" }),
  );
  expect(await transcripts.title("s1")).toBe("Second");
  expect(
    await new ClaudeTranscripts(join(dir, "missing")).title("s1"),
  ).toBeUndefined();
});

test("Claude's config directory comes from CLAUDE_CONFIG_DIR, or else ~/.claude", () => {
  expect(claudeConfigDir({ CLAUDE_CONFIG_DIR: "/elsewhere" })).toBe(
    "/elsewhere",
  );
  expect(claudeConfigDir({})).toMatch(/[/\\]\.claude$/);
});
