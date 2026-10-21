import { BOT_SESSION_RUN_TYPE, RunStarted } from "stelisjs/events";
import { afterEach, describe, expect, test } from "vitest";
import { testApp, type FakeBot, type TestApp } from "stelisjs/testing";
import { join } from "node:path";
import config from "../config.ts";
import { reviewsDir } from "../handlers/reviews.ts";
import { CreateChunk, LoadDiff, OpenReview } from "../commands/commands.ts";
import { reviewProjection } from "../events/projection.ts";
import type { Range } from "../events/schema.ts";
import { chatBots } from "../ui/reviewer/chat/ChatPanel.tsx";
import { agent, requests } from "./bots.ts";
import { foldStore } from "./store.ts";

const ranges: Range[] = [
  { part: "diff", file: "src/auth.ts", side: "additions", start: 11, end: 11, lines: ["+b"] },
];

let app: TestApp;

afterEach(async () => {
  await app?.stop();
});

async function askAbout(bot: FakeBot) {
  app = await testApp(config, {
    bots: { agent: bot },
    steps: () => ({
      parts: [
        {
          part: "diff",
          patchFile: "diff.patch",
          files: [],
          trees: { deletions: "index", additions: "worktree" },
        },
      ],
    }),
  });
  const opened = await app.send(
    OpenReview.create({ repo: "me/app", mode: "commit", refs: { commit: "abc123" } }),
  );
  const { reviewId } = opened.result as { reviewId: string };
  await app.send(LoadDiff.create({ reviewId }));
  const { snapshotId } = (await app.fold(reviewProjection)).reviews[reviewId]!.snapshot!;
  await app.send(
    CreateChunk.create({ reviewId, snapshotId, category: "agent", ranges, prompt: "Why?" }),
  );
}

async function panel() {
  await app.settled();
  const [chat] = chatBots(await foldStore(app));
  return chat!;
}

describe("the chat panel", () => {
  test("shows the question in the agent's chat and thinks while its session runs", async () => {
    let release!: () => void;
    const busy = new Promise<void>((resolve) => (release = resolve));
    await askAbout(async (session) => {
      await busy;
      await agent(session);
    });
    const chat = await panel();
    expect(chat).toMatchObject({ bot: "agent", thinking: true });
    expect(chat.terminalRunId).toBeTypeOf("string");
    expect(chat.entries).toHaveLength(1);
    expect(chat.entries[0]).toMatchObject({ from: "user" });
    expect(requests([{ content: chat.entries[0]!.text }])[0]).toMatchObject({
      repo: join(reviewsDir, "me/app", "commit-abc123"),
      prompt: "Why?",
    });

    release();
    expect(await panel()).toMatchObject({ thinking: false, terminalRunId: undefined });
  });

  test("the agent's reply shows after the question", async () => {
    await askAbout(async (session) => {
      await agent(session);
      await session.say("Recorded one explanation.");
    });
    const chat = await panel();
    expect(chat.entries.map(({ from, text }) => ({ from, text }))).toEqual([
      { from: "user", text: expect.stringContaining("requestId") },
      { from: "bot", text: "Recorded one explanation." },
    ]);
    const session = (await app.events())
      .filter((event) => RunStarted.is(event))
      .find((event) => event.payload.runType === BOT_SESSION_RUN_TYPE);
    expect(chat.entries[1]!.runId).toBe(session?.payload.runId);
  });

  test("a crashed session leaves a failed marker in the chat", async () => {
    await askAbout(() => {
      throw new Error("claude crashed");
    });
    const chat = await panel();
    expect(chat.entries.at(-1)).toMatchObject({ from: "system", status: "failed" });
    expect(chat.thinking).toBe(false);
  });
});
