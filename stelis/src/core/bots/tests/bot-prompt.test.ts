import { describe, expect, test } from "vite-plus/test";
import type { BotChannelMessage, ChannelMessage } from "../definitions/bot.js";
import type { ChannelState } from "../projections/channel-fold.js";
import {
  renderBotPrompt,
  type BotPromptInput,
} from "../services/bot-prompt.js";

const NOW = Date.parse("2026-11-28T12:00:00Z");
const minutesAgo = (minutes: number) =>
  new Date(NOW - minutes * 60_000).toISOString();

function message(
  messageId: string,
  authorId: string,
  content: string,
  extra: Partial<ChannelMessage> = {},
): ChannelMessage {
  return {
    messageId,
    channelId: "issues",
    authorId,
    mentions: [],
    content,
    at: minutesAgo(3),
    ...extra,
  };
}

function channel(
  messages: ChannelMessage[],
  extra: Partial<ChannelState> = {},
): ChannelState {
  return {
    channelId: "issues",
    name: "Issues",
    bots: [
      { bot: "project-manager", notify: "all" },
      { bot: "issue-router", notify: "mentions" },
    ],
    direct: false,
    openedAt: new Date(NOW - 3_600_000),
    openedPosition: 1,
    messages,
    ...extra,
  };
}

function render(
  input: Partial<BotPromptInput> & Pick<BotPromptInput, "channel" | "messages">,
) {
  return renderBotPrompt({
    bot: { id: "project-manager", instructions: "You keep the issues." },
    subscribed: [input.channel],
    now: NOW,
    forBot: (each) => each as BotChannelMessage,
    ...input,
  });
}

describe("renderBotPrompt", () => {
  test("a new session in a channel: instructions, new messages, history, subscriptions and the tools", () => {
    const earlier = [
      message("m1", "user", "add dark mode"),
      message("m2", "project-manager", "Wrote issue #3."),
    ];
    const asked = message("m3", "user", "and a light mode");
    const issues = channel([...earlier, asked]);
    const other = channel(
      [message("o1", "user", "hi", { at: minutesAgo(120) })],
      {
        channelId: "ops",
        name: "Ops",
      },
    );

    const { prompt, lastSeenMessageId } = render({
      channel: issues,
      messages: [asked],
      subscribed: [issues, other],
    });

    expect(prompt).toBe(
      [
        "You keep the issues.",
        "new messages in channel issues\n    from:user and a light mode",
        "message history for channel issues (capped at 5kb)\n    from:user add dark mode\n    from:project-manager Wrote issue #3.",
        'you are subscribed to\n    channel issues "Issues" (last message 3 minutes ago)\n    channel ops "Ops" (last message 2 hours ago)',
        [
          "if a message is trimmed, use getMessage(messageId) to get the full content",
          'for older messages, use getMessages("issues", { before: messageId, size: 10 })',
          'reply in the channel with sendMessage("issues", message)',
        ].join("\n"),
      ].join("\n\n"),
    );
    expect(lastSeenMessageId).toBe("m3");
  });

  test("a reply quotes the message it answers under it, and history names the message a reply answers", () => {
    const answered = message("m1", "project-manager", "Wrote issue #3.");
    const earlier = message("m2", "user", "thanks", { replyTo: "m1" });
    const reply = message("m3", "user", "make it blue", { replyTo: "m1" });

    const { prompt } = render({
      channel: channel([answered, earlier, reply]),
      messages: [reply],
    });

    expect(prompt.split("\n\n").slice(1, 3)).toEqual([
      "new messages in channel issues\n    from:user make it blue\n        in reply to from:project-manager Wrote issue #3.",
      'message history for channel issues (capped at 5kb)\n    from:project-manager Wrote issue #3.\n    from:user (in reply to message "m1") thanks',
    ]);
  });

  test("a resumed session gets the new messages and what others posted since its last turn", () => {
    const root = message("root", "system", "Issue #12");
    const seen = message("r1", "user", "why?");
    const own = message("r2", "issue-router", "Sent it to Implement.");
    const other = message("r3", "project-manager", "It failed on lint.");
    const failed = message("r4", "system", "Lint failed again", {
      mentions: ["issue-router"],
    });

    const { prompt, lastSeenMessageId } = render({
      bot: { id: "issue-router", instructions: "Never shown again." },
      channel: channel([root, seen, own, other, failed]),
      messages: [failed],
      resumed: { sessionId: "run-1", turns: 1, lastSeenMessageId: "r1" },
    });

    expect(prompt).toBe(
      [
        "you have been mentioned in channel issues\n    from:system Lint failed again",
        "since your last turn in channel issues (capped at 5kb)\n    from:project-manager It failed on lint.",
        'reply in the channel with sendMessage("issues", message)',
      ].join("\n\n"),
    );
    expect(lastSeenMessageId).toBe("r4");
  });

  test("history trims long messages and leaves out the oldest past the cap", () => {
    const long = "x".repeat(600);
    const history = Array.from({ length: 12 }, (_, index) =>
      message(`h${index}`, "user", long),
    );
    const asked = message("now", "user", "go");

    const { prompt } = render({
      channel: channel([...history, asked]),
      messages: [asked],
    });

    const block = prompt.split("\n\n")[2]!;
    const lines = block.split("\n").slice(1);
    expect(lines[0]).toBe(
      `    from:user ${"x".repeat(500)} (message "h3" is trimmed)`,
    );
    expect(lines).toHaveLength(9);
    expect(lines.at(-1)).toContain('(message "h11" is trimmed)');
  });

  test("new messages are given whole, with their attachments", () => {
    const file = {
      attachmentId: "a1",
      filename: "plan.png",
      mediaType: "image/png",
      size: 3,
      path: "/uploads/a1",
      url: "http://localhost/a1",
    };
    const asked = message("m1", "user", "y".repeat(600), {
      attachments: [file],
    });

    const { prompt } = render({ channel: channel([asked]), messages: [asked] });

    expect(prompt.split("\n\n")[1]).toBe(
      `new messages in channel issues\n    from:user ${"y".repeat(600)}\n        attachments (read each local path with your file tools; link its url): ${JSON.stringify([file])}`,
    );
  });
});
