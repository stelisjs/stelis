import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { BotToolResult, CommandResult } from "stelisjs";
import {
  app,
  bots,
  dispatch,
  state,
  steps,
  type FakeBot,
  type FakeBotSession,
} from "stelisjs/testing";
import {
  AddBreakpoint,
  CreateGuide,
  FinishGuide,
  LoadDiff,
  OpenReview,
} from "../commands/commands.ts";
import { reviewProjection, type Review } from "../events/projection.ts";
import type { Breakpoint } from "../events/schema.ts";
import type { GuideRequest } from "../bots/requests.ts";

export const source = [
  "export function login(email: string, password: string) {",
  "  const user = findUser(email);",
  "  if (!user) return { ok: false };",
  "  const token = sign(user.id, password);",
  "  return { ok: true, token };",
  "}",
  "",
];
export const patch = [
  "diff --git a/src/auth.ts b/src/auth.ts",
  "index 1111111..2222222 100644",
  "--- a/src/auth.ts",
  "+++ b/src/auth.ts",
  "@@ -1,5 +1,6 @@",
  " export function login(email: string, password: string) {",
  "   const user = findUser(email);",
  "+  if (!user) return { ok: false };",
  "   const token = sign(user.id, password);",
  "   return { ok: true, token };",
  " }",
];
export const lookup: Breakpoint = {
  file: "src/auth.ts",
  line: 2,
  variables: [
    { name: "email", value: '"alice@example.com"' },
    { name: "user", value: "undefined" },
  ],
};
export const refused: Breakpoint = {
  file: "src/auth.ts",
  line: 3,
  variables: [{ name: "user", value: "undefined" }],
};

export const requests = (messages: readonly { content: string }[]) =>
  messages.map((message) => JSON.parse(message.content) as GuideRequest);

export function outcome(result: BotToolResult) {
  if (!("status" in result)) {
    throw new Error("The tool answered a query.");
  }
  return result;
}

export async function makeRepo(): Promise<string> {
  const repo = await mkdtemp(join(tmpdir(), "reviewer-debugger-"));
  await mkdir(join(repo, "src"));
  await writeFile(join(repo, "src/auth.ts"), source.join("\n"));
  return repo;
}

export async function open(
  repo: string,
  debuggerBot: FakeBot,
  loaded: () => string[] = () => patch,
) {
  bots({ debugger: debuggerBot });
  steps(async ({ runId }) => {
    const patchFile = join(repo, `${runId}.patch`);
    await writeFile(patchFile, `${loaded().join("\n")}\n`);
    return {
      parts: [
        {
          part: "unstaged",
          patchFile,
          files: [{ path: "src/auth.ts", status: "modified", additions: 1, deletions: 0 }],
          trees: { deletions: "index", additions: "worktree" },
        },
      ],
    };
  });
  const { reviewId } = await dispatch(OpenReview, { repo, mode: "working", refs: {} });
  await dispatch(LoadDiff, { reviewId });
  return reviewId;
}

export async function reviewOf(reviewId: string): Promise<Review> {
  await app().settled();
  return state(reviewProjection).reviews[reviewId]!;
}

export async function guidesOf(reviewId: string) {
  return Object.values((await reviewOf(reviewId)).guides);
}

export async function create(session: FakeBotSession, reviewId: string, title: string) {
  const created = outcome(
    await session.tool(CreateGuide, { reviewId, title, scenario: `Alice tries ${title}.` }),
  );
  return (created.result as CommandResult<typeof CreateGuide>).guideId;
}

export async function write(session: FakeBotSession, reviewId: string, title: string) {
  const guideId = await create(session, reviewId, title);
  await session.tool(AddBreakpoint, {
    guideId,
    title: "Looking the user up",
    body: "The email is not registered.",
    breakpoint: lookup,
  });
  await session.tool(AddBreakpoint, {
    guideId,
    title: "Refusing the login",
    body: "Nothing was found, so the run leaves here.",
    breakpoint: refused,
  });
  await session.tool(FinishGuide, { guideId });
  return guideId;
}

export const session: FakeBot = async (session) => {
  for (const { reviewId } of requests(session.messages)) {
    await write(session, reviewId, "Unknown email");
  }
};
