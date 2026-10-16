import { BOT_SESSION_RUN_TYPE, RunStarted } from "stelisjs/events";
import { afterEach, describe, expect, test } from "vitest";
import { testApp, type FakeBot, type TestApp } from "stelisjs/testing";
import config from "../config.ts";
import { CreateChunk, LoadDiff, OpenReview } from "../commands/commands.ts";
import { reviewProjection } from "../events/projection.ts";
import type { Range } from "../events/schema.ts";
import { chatBots } from "../ui/reviewer/chat/ChatPanel.tsx";
import { explainer, requests } from "./bots.ts";
import { foldStore } from "./store.ts";

const ranges: Range[] = [
  { part: "diff", file: "src/auth.ts", side: "additions", start: 11, end: 11, lines: ["+b"] },
];

let app: TestApp;

afterEach(async () => {
  await app?.stop();
});

async function explainChunk(bot: FakeBot) {
  app = await testApp(config, {
    bots: { explainer: bot },
    steps: () => ({ parts: [{ part: "diff", patchFile: "diff.patch", files: [] }] }),
  });
  const opened = await app.send(
    OpenReview.create({ repo: "/Users/me/git/app", mode: "commit", refs: { commit: "abc123" } }),
  );
  const { reviewId } = opened.result as { reviewId: string };
  await app.send(LoadDiff.create({ reviewId }));
  const { snapshotId } = (await app.fold(reviewProjection)).reviews[reviewId]!.snapshot!;
  await app.send(CreateChunk.create({ reviewId, snapshotId, category: "explain", ranges }));
}

async function panel() {
  await app.settled();
  const [explainerChat, refactorerChat] = chatBots(await foldStore(app));
  return { explainerChat: explainerChat!, refactorerChat: refactorerChat! };
}

describe("the chat panel", () => {
  test("shows the request in the explainer's chat and thinks while its session runs", async () => {
    let release!: () => void;
    const busy = new Promise<void>((resolve) => (release = resolve));
    await explainChunk(async (session) => {
      await busy;
      await explainer(session);
    });
    const { explainerChat, refactorerChat } = await panel();
    expect(explainerChat).toMatchObject({ bot: "explainer", thinking: true });
    expect(explainerChat.terminalRunId).toBeTypeOf("string");
    expect(explainerChat.entries).toHaveLength(1);
    expect(explainerChat.entries[0]).toMatchObject({ from: "user" });
    expect(requests([{ content: explainerChat.entries[0]!.text }])[0]).toMatchObject({
      repo: "/Users/me/git/app",
    });
    expect(refactorerChat).toMatchObject({ chatId: undefined, entries: [], thinking: false });

    release();
    const after = await panel();
    expect(after.explainerChat).toMatchObject({ thinking: false, terminalRunId: undefined });
  });

  test("a bot's reply shows after the request", async () => {
    await explainChunk(async (session) => {
      await explainer(session);
      await session.say("Recorded one explanation.");
    });
    const { explainerChat } = await panel();
    expect(explainerChat.entries.map(({ from, text }) => ({ from, text }))).toEqual([
      { from: "user", text: expect.stringContaining("requestId") },
      { from: "bot", text: "Recorded one explanation." },
    ]);
    const session = (await app.events())
      .filter((event) => RunStarted.is(event))
      .find((event) => event.payload.runType === BOT_SESSION_RUN_TYPE);
    expect(explainerChat.entries[1]!.runId).toBe(session?.payload.runId);
  });

  test("a crashed session leaves a failed marker in the chat", async () => {
    await explainChunk(() => {
      throw new Error("claude crashed");
    });
    const { explainerChat } = await panel();
    expect(explainerChat.entries.at(-1)).toMatchObject({ from: "system", status: "failed" });
    expect(explainerChat.thinking).toBe(false);
  });
});
