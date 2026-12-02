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
import { botInChannel, defineChannel } from "../definitions/channel.js";
import { defineWorkflow } from "../../workflows/definitions/workflow.js";

const Rebase = command(
  "Rebase",
  z.object({ branch: z.string(), force: z.boolean().optional() }),
);

describe("defineBot", () => {
  test("fills in empty tools and 20 turns and keeps the rest", () => {
    const bot = defineBot({
      id: "helper",
      name: "helper",
      instructions: "Be brief.",
      newSession: "true",
    });
    expect(bot).toEqual({
      id: "helper",
      name: "helper",
      instructions: "Be brief.",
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

  test("refuses instructions that are not strings and turns that are not a positive integer", () => {
    expect(() =>
      defineBot({
        id: "helper",
        name: "helper",
        newSession: "true",
        instructions: 3 as unknown as string,
      }),
    ).toThrow("instructions must be a string");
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

  test("subscribes bots by definition or id, each with its own instructions", () => {
    expect(
      defineChannel({
        id: "issues",
        name: "Issues",
        bots: [
          {
            bot: helper,
            notify: "all",
            instructions: "Each thread is an issue.",
          },
          { bot: "router", notify: "mentions" },
        ],
      }),
    ).toEqual({
      id: "issues",
      name: "Issues",
      bots: [
        {
          bot: "helper",
          notify: "all",
          instructions: "Each thread is an issue.",
        },
        { bot: "router", notify: "mentions" },
      ],
      workflows: [],
    });
  });

  test("lists workflows, and refuses one twice or one that is no workflow", () => {
    const greet = defineWorkflow({
      id: "greet",
      stages: [{ name: "Greet", bot: helper, message: "say hello" }],
    });
    const channel = { id: "issues", name: "Issues", bots: [] };
    expect(defineChannel({ ...channel, workflows: [greet] }).workflows).toEqual(
      [greet],
    );
    expect(() =>
      defineChannel({ ...channel, workflows: [greet, greet] }),
    ).toThrow('Channel "issues" lists workflow "greet" twice.');
    expect(() =>
      defineChannel({ ...channel, workflows: [{ id: "greet" } as never] }),
    ).toThrow(/must come from defineWorkflow\(\)\n  → at workflows\[0\]/);
  });

  test("refuses an empty id or name, a bad notify, instructions or config, and a bot twice", () => {
    expect(() => defineChannel({ id: " ", name: "Issues", bots: [] })).toThrow(
      /must not be empty\n  → at id/,
    );
    expect(() => defineChannel({ id: "issues", name: "", bots: [] })).toThrow(
      /must not be empty\n  → at name/,
    );
    expect(() =>
      defineChannel({
        id: "issues",
        name: "Issues",
        bots: [
          { bot: helper, notify: "all", instructions: 3 as unknown as string },
        ],
      }),
    ).toThrow(/at bots\[0\]\.instructions/);
    expect(() =>
      defineChannel({
        id: "issues",
        name: "Issues",
        bots: [{ bot: helper, notify: "all", config: [] as never }],
      }),
    ).toThrow(/at bots\[0\]\.config/);
    expect(() =>
      defineChannel({
        id: "issues",
        name: "Issues",
        bots: [{ bot: helper, notify: "some" as "all" }],
      }),
    ).toThrow(/at bots\[0\]\.notify/);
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

describe("botInChannel", () => {
  const helper = defineBot({
    id: "helper",
    name: "Helper",
    instructions: "Be brief.",
    configurable: {
      model: z.enum(["opus", "sonnet"]).default("sonnet"),
      effort: z.enum(["low", "high"]).default("low"),
    },
    newSession: "true",
    mcpTools: [Rebase],
  });

  test("replaces the bot's instructions, tools and the settings the channel names", () => {
    const channel = defineChannel({
      id: "issues",
      name: "Issues",
      bots: [
        {
          bot: helper,
          notify: "all",
          instructions: "Each thread is an issue.",
          mcpTools: [],
          config: { model: "opus" },
        },
      ],
    });

    expect(botInChannel(helper, channel)).toMatchObject({
      instructions: "Each thread is an issue.",
      mcpTools: [],
      config: { model: "opus", effort: "low" },
    });
  });

  test("leaves a bot the channel does not override, or does not subscribe, as it is", () => {
    const plain = defineChannel({
      id: "issues",
      name: "Issues",
      bots: [{ bot: helper, notify: "all" }],
    });
    const other = defineChannel({ id: "ops", name: "Ops", bots: [] });

    expect(botInChannel(helper, plain)).toEqual(helper);
    expect(botInChannel(helper, other)).toBe(helper);
    expect(botInChannel(helper, undefined)).toBe(helper);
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
