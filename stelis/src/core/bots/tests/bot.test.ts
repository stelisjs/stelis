import { describe, expect, test } from "vite-plus/test";
import { z } from "zod";
import { command } from "../../eventsourcing/definitions/command.js";
import {
  botOrigin,
  defineBot,
  isBotDef,
  parseMentions,
  parseToolInput,
} from "../definitions/bot.js";
import { defineChannel } from "../definitions/channel.js";

const Rebase = command(
  "Rebase",
  z.object({ branch: z.string(), force: z.boolean().optional() }),
);

describe("defineBot", () => {
  test("fills in empty tools and 20 turns and keeps the rest", () => {
    const bot = defineBot({
      id: "helper",
      name: "helper",
      prompt: "Be brief.",
      newSession: "true",
    });
    expect(bot).toEqual({
      id: "helper",
      name: "helper",
      prompt: "Be brief.",
      configurable: {},
      config: {},
      maxTurns: 20,
      newSession: "true",
      reopenTerminal: undefined,
      mcpTools: [],
    });
  });

  test.each([undefined, "", " "])("rejects a missing or empty ID: %s", (id) => {
    expect(() =>
      defineBot({ id: id as string, name: "Helper", newSession: "true" }),
    ).toThrow(/non-empty ID/);
  });

  test.each(["user", "system"])("refuses the author ID %s", (id) => {
    expect(() => defineBot({ id, name: "Helper", newSession: "true" })).toThrow(
      /names a message's author/,
    );
  });

  test("keeps identity independent of the display name", () => {
    const first = defineBot({
      id: "stable",
      name: "Original",
      newSession: "true",
    });
    const renamed = defineBot({ ...first, name: "Renamed" });
    expect(renamed.id).toBe(first.id);
    expect(renamed.name).toBe("Renamed");
    expect(isBotDef({ ...renamed, id: undefined })).toBe(false);
  });

  test("refuses an empty name or a missing command", () => {
    expect(() =>
      defineBot({ id: "helper", name: " ", newSession: "true" }),
    ).toThrow(/non-empty name/);
    expect(() =>
      defineBot({ id: "x", name: "x", newSession: 3 as unknown as string }),
    ).toThrow(/needs a `newSession`/);
  });

  test("refuses a prompt that is not a string and turns that are not a positive integer", () => {
    expect(() =>
      defineBot({
        id: "helper",
        name: "helper",
        newSession: "true",
        prompt: 3 as unknown as string,
      }),
    ).toThrow("prompt must be a string");
    for (const maxTurns of [0, 1.5]) {
      expect(() =>
        defineBot({
          id: "helper",
          name: "helper",
          newSession: "true",
          maxTurns,
        }),
      ).toThrow("maxTurns must be a positive integer");
    }
  });

  test("a bot's origin carries its id", () => {
    expect(botOrigin("helper")).toBe("bot:helper");
  });

  test("recognizes a definition and rejects the old command-only shape", () => {
    expect(
      isBotDef(defineBot({ id: "helper", name: "helper", newSession: "true" })),
    ).toBe(true);
    expect(isBotDef({ name: "helper", command: "true", mcpTools: [] })).toBe(
      false,
    );
  });
});

describe("parseMentions", () => {
  const bots = ["issue-router", "project-manager", "pm"];

  test("finds each bot named as @botId once, in the order of the bots", () => {
    expect(
      parseMentions(
        "@project-manager, ask @issue-router. Thanks @issue-router!",
        bots,
      ),
    ).toEqual(["issue-router", "project-manager"]);
  });

  test("ignores names that only start with a bot id, emails and unknown bots", () => {
    expect(
      parseMentions("@pmx and me@pm.dev and @issue-router-2 and @other", bots),
    ).toEqual([]);
  });
});

describe("defineChannel", () => {
  const helper = defineBot({
    id: "helper",
    name: "Helper",
    newSession: "true",
  });

  test("subscribes bots by definition or id", () => {
    expect(
      defineChannel({
        id: "issues",
        name: "Issues",
        bots: [
          { bot: helper, notify: "all" },
          { bot: "router", notify: "mentions" },
        ],
      }),
    ).toEqual({
      id: "issues",
      name: "Issues",
      bots: [
        { bot: "helper", notify: "all" },
        { bot: "router", notify: "mentions" },
      ],
    });
  });

  test("refuses an empty id or name, an unknown notify and a bot twice", () => {
    expect(() => defineChannel({ id: " ", name: "Issues", bots: [] })).toThrow(
      /non-empty ID/,
    );
    expect(() => defineChannel({ id: "issues", name: "", bots: [] })).toThrow(
      /non-empty name/,
    );
    expect(() =>
      defineChannel({
        id: "issues",
        name: "Issues",
        bots: [{ bot: helper, notify: "some" as "all" }],
      }),
    ).toThrow(/use "all" or "mentions"/);
    expect(() =>
      defineChannel({
        id: "issues",
        name: "Issues",
        bots: [
          { bot: helper, notify: "all" },
          { bot: "helper", notify: "mentions" },
        ],
      }),
    ).toThrow(/subscribes bot "helper" twice/);
  });
});

describe("parseToolInput", () => {
  test("returns the parsed input, or the zod issues", () => {
    expect(parseToolInput(Rebase, { branch: "main" })).toEqual({
      success: true,
      data: { branch: "main" },
    });
    expect(parseToolInput(Rebase, { branch: 5 }).success).toBe(false);
    const rejected = parseToolInput(Rebase, { force: "yes" });
    expect(rejected.success).toBe(false);
    if (!rejected.success) {
      expect(rejected.issues.map((issue) => issue.path.join("."))).toEqual([
        "branch",
        "force",
      ]);
    }
  });
});
